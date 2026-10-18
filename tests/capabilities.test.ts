import type Database from 'better-sqlite3';
import { describe, expect, it, vi } from 'vitest';
import { z } from 'zod';
import { buildContext } from '../src/main/ai/aiContext';
import { run, saveAiSettings } from '../src/main/ai/aiService';
import {
  getCapability,
  listCapabilities,
  register
} from '../src/main/ai/capabilities/registry';
import {
  ConcretizeOut,
  DebriefOut,
  OnboardInterviewOut,
  QuickCaptureOut,
  type ConcretizeOutput,
  type OnboardInterviewOutput
} from '../src/main/ai/capabilities/schemas';
import type { Capability } from '../src/main/ai/capabilities/types';
import type { FetchLike } from '../src/main/ai/modelAdapter';
import type { AiLocator } from '../src/shared/types';
import { getStudyDate } from '../src/shared/date';
import { insertMaterial } from '../src/main/repositories/materialRepo';
import { insertProfile } from '../src/main/repositories/profileRepo';
import { insertTask } from '../src/main/repositories/taskRepo';
import {
  insertTestNode,
  insertTestProfile,
  makeTestDb
} from './helpers/db';
import { makeTestSecrets } from './helpers/secrets';

function handlerOf(fetchImpl: unknown): FetchLike {
  return fetchImpl as FetchLike;
}

function fakeFetch(content: unknown) {
  return vi.fn(async () => ({
    ok: true,
    status: 200,
    json: async () => ({
      model: 'test-model',
      choices: [
        {
          message: {
            content:
              typeof content === 'string' ? content : JSON.stringify(content)
          }
        }
      ]
    })
  }));
}

/** 记录发给 fetch 的请求体，便于检查提示词内容。 */
function recordingFetch(content: unknown) {
  const bodies: string[] = [];
  const fetchImpl = vi.fn(async (_url: string, init: { body: string }) => {
    bodies.push(init.body);
    return {
      ok: true,
      status: 200,
      json: async () => ({
        model: 'test-model',
        choices: [
          {
            message: {
              content:
                typeof content === 'string' ? content : JSON.stringify(content)
            }
          }
        ]
      })
    };
  });
  return { fetch: handlerOf(fetchImpl), bodies };
}

function requestMessages(body: string): { role: string; content: string }[] {
  return (
    JSON.parse(body) as {
      messages: { role: string; content: string }[];
    }
  ).messages;
}

/** 按顺序返回不同响应，并记录每次请求体。 */
function sequenceFetch(contents: unknown[]) {
  const bodies: string[] = [];
  const fetchImpl = vi.fn(
    async (_url: string, init: { body: string }) => {
      bodies.push(init.body);
      const content = contents.shift();
      return {
        ok: true,
        status: 200,
        json: async () => ({
          model: 'test-model',
          choices: [
            {
              message: {
                content:
                  typeof content === 'string'
                    ? content
                    : JSON.stringify(content)
              }
            }
          ]
        })
      };
    }
  );
  return { fetch: handlerOf(fetchImpl), bodies, calls: fetchImpl };
}

const ONBOARD_INPUT = {
  answers: ['有实验课', '数学最没底', '去年学过'],
  intensity: 'standard' as const,
  capacityMin: 480,
  materials: [
    { title: '《数学 1000 题》', kind: 'question_bank' as const, subjectCode: 'math' as const }
  ]
};

function makeFixture() {
  const db = makeTestDb();
  const profileId = 'profile-a';
  insertTestProfile(db, profileId);
  const nodeId = insertTestNode(db, profileId, 'math');
  insertMaterial(db, {
    id: 'mat-1',
    profileId,
    subjectId: 'subject-math',
    title: '《数学 1000 题》',
    kind: 'question_bank',
    edition: null,
    note: null,
    active: true
  });
  const now = Date.now();
  insertTask(db, {
    id: 'task-1',
    profileId,
    title: '极限练习',
    type: 'study',
    plannedMin: 45,
    actualMin: null,
    scheduledDate: getStudyDate(new Date()),
    status: 'todo',
    priorityScore: 0,
    isMainline: true,
    source: 'manual',
    locked: false,
    notes: 'SECRET_TASK_NOTE',
    materialId: 'mat-1',
    materialRef: '第 1 章',
    specificity: 'coarse',
    doneCriteria: null,
    createdAt: now,
    updatedAt: now
  });
  return { db, profileId, nodeId, taskId: 'task-1' };
}

function enableAi(db: Database.Database, secrets: ReturnType<typeof makeTestSecrets>) {
  saveAiSettings(db, secrets, {
    enabled: true,
    baseUrl: 'https://api.test/v1',
    model: 'test-model',
    apiKey: 'sk-test-1234'
  });
}

function callLogRows(db: Database.Database) {
  return db
    .prepare('SELECT * FROM ai_call_log ORDER BY rowid')
    .all() as {
    capability: string;
    model: string;
    duration_ms: number;
    ok: number;
    error_code: string | null;
  }[];
}

const VALID_INPUTS: Record<string, unknown> = {
  'onboard.interview': ONBOARD_INPUT,
  'task.concretize': {},
  'task.debrief': { reflection: '概念不清，定义没记住' },
  'node.ask': { question: '极限的定义是什么？' },
  'log.quickCapture': { text: '明天复习数学 30 分钟' }
};

describe('capability registry', () => {
  it('exposes the full 12-capability map with exactly 5 implemented', () => {
    const list = listCapabilities();
    expect(list).toHaveLength(12);
    expect(list.filter((entry) => entry.implemented)).toHaveLength(5);
    expect(list.map((entry) => entry.id)).toEqual([
      'onboard.interview',
      'task.concretize',
      'task.debrief',
      'node.ask',
      'log.quickCapture',
      'day.rebalance',
      'week.review',
      'material.suggest',
      'task.breakdown',
      'material.generateItems',
      'error.rootCause',
      'node.teachBack'
    ]);
    expect(
      list.filter((entry) => entry.implemented).map((entry) => entry.id)
    ).toEqual([
      'onboard.interview',
      'task.concretize',
      'task.debrief',
      'node.ask',
      'log.quickCapture'
    ]);
  });

  it('rejects an incomplete capability at registration time', () => {
    const incomplete = {
      id: 'test.incomplete',
      input: z.object({}),
      output: z.object({}),
      systemPrompt: '只输出 json',
      buildUserMessage: () => '只输出 json'
      // fallback 缺失
    } as unknown as Capability<unknown, unknown>;

    expect(() => register(incomplete)).toThrow('INVALID_CAPABILITY:fallback');
    expect(() => getCapability('test.incomplete')).toThrow(
      'UNKNOWN_CAPABILITY'
    );
  });

  it('requires buildStandaloneContext when requiresProfile is false', () => {
    const malformed = {
      id: 'test.standalone',
      input: z.object({}),
      output: z.object({}),
      systemPrompt: '只输出 json',
      buildUserMessage: () => '只输出 json',
      fallback: () => ({}),
      requiresProfile: false
      // buildStandaloneContext 缺失
    } as unknown as Capability<unknown, unknown>;

    expect(() => register(malformed)).toThrow(
      'INVALID_CAPABILITY:buildStandaloneContext'
    );
    expect(() => getCapability('test.standalone')).toThrow(
      'UNKNOWN_CAPABILITY'
    );
  });

  it('throws UNKNOWN_CAPABILITY for unregistered ids', async () => {
    const { db, profileId } = makeFixture();
    const secrets = makeTestSecrets();
    const fetchImpl = vi.fn();

    await expect(
      run(
        db,
        secrets,
        profileId,
        { capability: 'not.registered', input: {}, locator: {} },
        handlerOf(fetchImpl),
        0
      )
    ).rejects.toThrow('UNKNOWN_CAPABILITY');

    expect(fetchImpl).not.toHaveBeenCalled();
    expect(callLogRows(db)).toHaveLength(0);
    db.close();
  });

  it('throws a schema error before any fetch for invalid input', async () => {
    const { db, profileId } = makeFixture();
    const secrets = makeTestSecrets();
    enableAi(db, secrets);
    const fetchImpl = vi.fn();

    await expect(
      run(
        db,
        secrets,
        profileId,
        { capability: 'task.debrief', input: {}, locator: {} },
        handlerOf(fetchImpl),
        0
      )
    ).rejects.toThrow('INVALID_CAPABILITY_INPUT:task.debrief');

    expect(fetchImpl).not.toHaveBeenCalled();
    expect(callLogRows(db)).toHaveLength(0);
    db.close();
  });
});

describe('aiService.run fallback and orchestration', () => {
  it('returns a fallback without fetch when AI is disabled or has no key', async () => {
    const { db, profileId, taskId } = makeFixture();
    const secrets = makeTestSecrets();
    const fetchImpl = vi.fn();
    const request = {
      capability: 'task.debrief',
      input: { reflection: '时间不够' },
      locator: { taskId }
    };

    const disabled = await run(
      db,
      secrets,
      profileId,
      request,
      handlerOf(fetchImpl),
      0
    );
    expect(disabled.source).toBe('fallback');
    expect(disabled.errorCode).toBe('AI_DISABLED');
    expect(DebriefOut.safeParse(disabled.output).success).toBe(true);

    // AI 开启但没有 Key 仍是同一条短路路径。
    saveAiSettings(db, secrets, { enabled: true });
    const noKey = await run(
      db,
      secrets,
      profileId,
      request,
      handlerOf(fetchImpl),
      0
    );
    expect(noKey.source).toBe('fallback');
    expect(noKey.errorCode).toBe('AI_DISABLED');
    expect(fetchImpl).not.toHaveBeenCalled();
    expect(callLogRows(db)).toHaveLength(0);

    db.close();
  });

  it('falls back without throwing when the model returns invalid JSON', async () => {
    const { db, profileId } = makeFixture();
    const secrets = makeTestSecrets();
    enableAi(db, secrets);
    const fetchImpl = fakeFetch('这不是 JSON');

    const result = await run(
      db,
      secrets,
      profileId,
      {
        capability: 'log.quickCapture',
        input: { text: '明天复习数学' },
        locator: {}
      },
      handlerOf(fetchImpl),
      0
    );

    expect(result.source).toBe('fallback');
    expect(result.errorCode).toBe('AI_INVALID_JSON');
    expect(QuickCaptureOut.safeParse(result.output).success).toBe(true);
    expect(fetchImpl).toHaveBeenCalledTimes(1);

    const rows = callLogRows(db);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      capability: 'log.quickCapture',
      ok: 0,
      error_code: 'AI_INVALID_JSON'
    });

    db.close();
  });

  it('nulls an unknown materialId after task.concretize and keeps suggestedMaterial', async () => {
    const { db, profileId, nodeId } = makeFixture();
    const secrets = makeTestSecrets();
    enableAi(db, secrets);

    const suggestedMaterial = { title: '补充习题册', kind: 'question_bank' };
    const fetchImpl = fakeFetch({
      title: '极限专项',
      materialId: 'material-does-not-exist',
      materialRef: '第 1 章 1–10 题',
      plannedMin: 45,
      steps: [{ text: '完成 1–10 题', plannedMin: 30 }],
      doneCriteria: '能复述极限定义',
      rationale: '按节点与材料生成',
      suggestedMaterial
    });

    const result = await run(
      db,
      secrets,
      profileId,
      {
        capability: 'task.concretize',
        input: {},
        locator: { nodeId }
      },
      handlerOf(fetchImpl),
      0
    );

    expect(result.source).toBe('ai');
    const output = result.output as ConcretizeOutput;
    expect(output.materialId).toBeNull();
    expect(output.suggestedMaterial).toEqual(suggestedMaterial);
    expect(ConcretizeOut.safeParse(output).success).toBe(true);
    expect(callLogRows(db)).toHaveLength(1);

    db.close();
  });

  it('keeps a materialId that is present in the rebuilt context', async () => {
    const { db, profileId, nodeId } = makeFixture();
    const secrets = makeTestSecrets();
    enableAi(db, secrets);
    const fetchImpl = fakeFetch({
      title: '极限专项',
      materialId: 'mat-1',
      materialRef: '第 1 章',
      plannedMin: 45,
      steps: [{ text: '完成 1–10 题', plannedMin: 30 }],
      doneCriteria: '能复述极限定义',
      rationale: '材料来自上下文',
      suggestedMaterial: null
    });

    const result = await run(
      db,
      secrets,
      profileId,
      { capability: 'task.concretize', input: {}, locator: { nodeId } },
      handlerOf(fetchImpl),
      0
    );

    expect((result.output as ConcretizeOutput).materialId).toBe('mat-1');
    db.close();
  });

  it('produces a schema-valid fallback for every implemented capability', () => {
    const { db, profileId, nodeId, taskId } = makeFixture();
    const context = buildContext(db, profileId, { nodeId, taskId });

    for (const id of Object.keys(VALID_INPUTS)) {
      const capability = getCapability(id);
      const output = capability.fallback(context, VALID_INPUTS[id]);
      const parsed = capability.output.safeParse(output);
      expect(parsed.success, `${id} fallback failed its output schema`).toBe(
        true
      );
    }

    db.close();
  });

  it('writes one ai_call_log row per attempt and none for the disabled path', async () => {
    const { db, profileId, nodeId } = makeFixture();
    const secrets = makeTestSecrets();

    await run(
      db,
      secrets,
      profileId,
      {
        capability: 'log.quickCapture',
        input: { text: '记录一' },
        locator: {}
      },
      handlerOf(vi.fn()),
      0
    );
    expect(callLogRows(db)).toHaveLength(0);

    saveAiSettings(db, secrets, { enabled: true });
    await run(
      db,
      secrets,
      profileId,
      {
        capability: 'log.quickCapture',
        input: { text: '记录二' },
        locator: {}
      },
      handlerOf(vi.fn()),
      0
    );
    expect(callLogRows(db)).toHaveLength(0);

    enableAi(db, secrets);

    const successFetch = fakeFetch({ kind: 'note', title: '记录三' });
    const success = await run(
      db,
      secrets,
      profileId,
      {
        capability: 'log.quickCapture',
        input: { text: '记录三' },
        locator: {}
      },
      handlerOf(successFetch),
      0
    );
    expect(success.source).toBe('ai');

    const failureFetch = fakeFetch('SECRET_RESPONSE_BODY not json');
    await run(
      db,
      secrets,
      profileId,
      {
        capability: 'log.quickCapture',
        input: { text: '记录四' },
        locator: {}
      },
      handlerOf(failureFetch),
      0
    );

    const mismatchFetch = fakeFetch({ answer: 123 });
    await run(
      db,
      secrets,
      profileId,
      { capability: 'node.ask', input: { question: '极限？' }, locator: { nodeId } },
      handlerOf(mismatchFetch),
      0
    );

    const rows = callLogRows(db);
    // node.ask 的 schema 不符会触发一次修复重试，因此共 4 行。
    expect(rows).toHaveLength(4);
    expect(rows[0]).toMatchObject({
      capability: 'log.quickCapture',
      model: 'test-model',
      ok: 1,
      error_code: null
    });
    expect(rows[0].duration_ms).toBeGreaterThanOrEqual(0);
    expect(rows[1]).toMatchObject({
      capability: 'log.quickCapture',
      ok: 0,
      error_code: 'AI_INVALID_JSON'
    });
    expect(rows[2]).toMatchObject({
      capability: 'node.ask',
      ok: 0,
      error_code: 'AI_SCHEMA_MISMATCH'
    });
    expect(rows[3]).toMatchObject({
      capability: 'node.ask',
      ok: 0,
      error_code: 'AI_SCHEMA_MISMATCH'
    });

    // 日志列里绝不出现请求或响应正文。
    expect(JSON.stringify(rows)).not.toContain('SECRET_RESPONSE_BODY');
    expect(JSON.stringify(rows)).not.toContain('SECRET_TASK_NOTE');

    db.close();
  });

  it('resolves PROFILE_NOT_FOUND for a deleted profile instead of rejecting', async () => {
    const { db } = makeFixture();
    const secrets = makeTestSecrets();
    enableAi(db, secrets);
    const fetchImpl = vi.fn();

    const result = await run(
      db,
      secrets,
      // 不存在 / 已删除的档案 id。
      'profile-deleted',
      { capability: 'task.concretize', input: {}, locator: {} },
      handlerOf(fetchImpl),
      0
    );

    expect(result).toMatchObject({
      ok: true,
      source: 'fallback',
      errorCode: 'PROFILE_NOT_FOUND'
    });
    expect(ConcretizeOut.safeParse(result.output).success).toBe(true);
    // 不建上下文、不联网、不写日志。
    expect(fetchImpl).not.toHaveBeenCalled();
    expect(callLogRows(db)).toHaveLength(0);

    db.close();
  });

  it('maps a thrown network error to AI_NETWORK without rejecting', async () => {
    const { db, profileId } = makeFixture();
    const secrets = makeTestSecrets();
    enableAi(db, secrets);
    const fetchImpl = vi.fn(async () => {
      throw new Error('boom');
    });

    const result = await run(
      db,
      secrets,
      profileId,
      {
        capability: 'log.quickCapture',
        input: { text: '明天复习数学' },
        locator: {}
      },
      handlerOf(fetchImpl),
      0
    );

    expect(result.source).toBe('fallback');
    expect(result.errorCode).toBe('AI_NETWORK');
    expect(QuickCaptureOut.safeParse(result.output).success).toBe(true);

    db.close();
  });

  it('maps an AbortError rejection to AI_TIMEOUT', async () => {
    const { db, profileId } = makeFixture();
    const secrets = makeTestSecrets();
    enableAi(db, secrets);
    const fetchImpl = vi.fn(async () => {
      throw Object.assign(new Error('aborted'), { name: 'AbortError' });
    });

    const result = await run(
      db,
      secrets,
      profileId,
      {
        capability: 'log.quickCapture',
        input: { text: '明天复习数学' },
        locator: {}
      },
      handlerOf(fetchImpl),
      0
    );

    expect(result.source).toBe('fallback');
    expect(result.errorCode).toBe('AI_TIMEOUT');
    expect(callLogRows(db)[0]).toMatchObject({
      ok: 0,
      error_code: 'AI_TIMEOUT'
    });

    db.close();
  });

  it('never writes user input into ai_call_log', async () => {
    const { db, profileId, taskId } = makeFixture();
    const secrets = makeTestSecrets();
    enableAi(db, secrets);

    const reflection = 'SECRET_INPUT_SENTINEL：概念不清';
    await run(
      db,
      secrets,
      profileId,
      {
        capability: 'task.debrief',
        input: { reflection },
        locator: { taskId }
      },
      handlerOf(fakeFetch({ blockerType: 'concept', nextAction: '复述定义' })),
      0
    );

    const rows = db.prepare('SELECT * FROM ai_call_log').all();
    expect(rows).toHaveLength(1);
    expect(JSON.stringify(rows)).not.toContain('SECRET_INPUT_SENTINEL');

    db.close();
  });

  it('drops extra renderer input and locator fields before calling the model', async () => {
    const { db, profileId, nodeId } = makeFixture();
    const secrets = makeTestSecrets();
    enableAi(db, secrets);
    const recorded = recordingFetch({
      title: '极限专项',
      materialId: 'mat-1',
      materialRef: '第 1 章',
      plannedMin: 45,
      steps: [{ text: '完成 1–10 题', plannedMin: 30 }],
      doneCriteria: '能复述极限定义',
      rationale: 'ok',
      suggestedMaterial: null
    });

    const result = await run(
      db,
      secrets,
      profileId,
      {
        capability: 'task.concretize',
        input: { hint: 'x', evil: 'SECRET_EXTRA' },
        locator: { nodeId, evil: 'SECRET_EXTRA' } as unknown as AiLocator
      },
      recorded.fetch,
      0
    );

    expect(result.source).toBe('ai');
    expect(recorded.bodies).toHaveLength(1);
    const messages = requestMessages(recorded.bodies[0]);
    const payload = messages.map((message) => message.content).join('\n');
    expect(payload).not.toContain('SECRET_EXTRA');
    expect(payload).toContain('"hint":"x"');
    expect(payload).toContain(nodeId);

    db.close();
  });

  it('rejects a cross-profile materialId even when that profile exists', async () => {
    const { db, profileId, nodeId } = makeFixture();
    const secrets = makeTestSecrets();
    enableAi(db, secrets);

    insertProfile(db, {
      id: 'profile-b',
      name: '另一个档案',
      examDate: '2027-12-19',
      dailyCapacityMin: 300,
      timezone: 'Asia/Shanghai',
      active: false,
      intensity: 'standard',
      weeklyTargetDays: 5,
      capacitySource: 'user',
      capacityConfidence: 0.5
    });
    insertTestNode(db, 'profile-b', '825');
    insertMaterial(db, {
      id: 'mat-b',
      profileId: 'profile-b',
      subjectId: 'subject-825',
      title: 'B 档案的资料',
      kind: 'book',
      edition: null,
      note: null,
      active: true
    });

    const fetchImpl = fakeFetch({
      title: '极限专项',
      materialId: 'mat-b',
      materialRef: '第 1 章',
      plannedMin: 45,
      steps: [{ text: '完成 1–10 题', plannedMin: 30 }],
      doneCriteria: '能复述极限定义',
      rationale: '来自别的档案',
      suggestedMaterial: null
    });

    const result = await run(
      db,
      secrets,
      profileId,
      { capability: 'task.concretize', input: {}, locator: { nodeId } },
      handlerOf(fetchImpl),
      0
    );

    expect(result.source).toBe('ai');
    expect((result.output as ConcretizeOutput).materialId).toBeNull();
    expect(ConcretizeOut.safeParse(result.output).success).toBe(true);

    db.close();
  });

  it('rejects out-of-range quick capture output and falls back', async () => {
    const { db, profileId } = makeFixture();
    const secrets = makeTestSecrets();
    enableAi(db, secrets);
    const fetchImpl = fakeFetch({
      kind: 'task',
      title: '',
      plannedMin: -30,
      date: '2026-13-40'
    });

    const result = await run(
      db,
      secrets,
      profileId,
      {
        capability: 'log.quickCapture',
        input: { text: '明天复习数学' },
        locator: {}
      },
      handlerOf(fetchImpl),
      0
    );

    expect(result.source).toBe('fallback');
    expect(result.errorCode).toBe('AI_SCHEMA_MISMATCH');
    expect(QuickCaptureOut.safeParse(result.output).success).toBe(true);

    db.close();
  });

  it('rejects an invalid calendar date in quick capture input before fetch', async () => {
    const { db, profileId } = makeFixture();
    const secrets = makeTestSecrets();
    enableAi(db, secrets);
    const fetchImpl = vi.fn();

    await expect(
      run(
        db,
        secrets,
        profileId,
        {
          capability: 'log.quickCapture',
          input: { text: '明天复习数学', date: '2026-13-40' },
          locator: {}
        },
        handlerOf(fetchImpl),
        0
      )
    ).rejects.toThrow('INVALID_CAPABILITY_INPUT:log.quickCapture');

    expect(fetchImpl).not.toHaveBeenCalled();
    db.close();
  });

  it('runs onboard.interview with no profile and a disabled AI', async () => {
    const db = makeTestDb();
    const secrets = makeTestSecrets();

    const result = await run(db, secrets, null, {
      capability: 'onboard.interview',
      input: {
        answers: ['有实验课', '数学最没底', '去年学过'],
        intensity: 'floor',
        capacityMin: 180,
        materials: [
          { title: '1000 题', kind: 'question_bank', subjectCode: 'math' }
        ]
      }
    });

    expect(result.source).toBe('fallback');
    expect(result.errorCode).toBe('AI_DISABLED');
    const output = result.output as OnboardInterviewOutput;
    expect(output.rationale).toContain('保底');
    expect(output.rationale).toContain('180');
    expect(OnboardInterviewOut.safeParse(output).success).toBe(true);

    db.close();
  });

  it('sends only standalone onboarding context to the model', async () => {
    const db = makeTestDb();
    const secrets = makeTestSecrets();
    enableAi(db, secrets);

    const answers = ['有实验课', '数学最没底', '去年学过'] as [
      string,
      string,
      string
    ];
    const recorded = recordingFetch({
      capacityAdjustMin: 0,
      riskSubjects: ['math'],
      traits: [{ key: 'rhythm', text: '先跑一周', confidence: 0.5 }],
      rationale: '按回答草案'
    });

    const result = await run(
      db,
      secrets,
      // 即使尚无活动档案，standalone 能力也能调用。
      null,
      {
        capability: 'onboard.interview',
        input: {
          answers,
          intensity: 'floor',
          capacityMin: 180,
          materials: [
            { title: '1000 题', kind: 'question_bank', subjectCode: 'math' }
          ]
        },
        locator: {}
      },
      recorded.fetch,
      0
    );

    expect(result.source).toBe('ai');
    const text = requestMessages(recorded.bodies[0])
      .map((message) => message.content)
      .join('\n');
    for (const answer of answers) expect(text).toContain(answer);
    expect(text).toContain('1000 题');
    expect(text).toContain('"intensity":"floor"');
    expect(text).toContain('"capacityMin":180');
    // standalone 上下文不含任何数据库档案字段。
    expect(text).not.toContain('测试用户');
    expect(text).not.toContain('Asia/Shanghai');
    expect(text).not.toContain('2026-12-19');

    db.close();
  });

  it('returns AI_UNKNOWN when reading AI config throws', async () => {
    const db = makeTestDb();
    const secrets = makeTestSecrets();
    // 关闭数据库后读取设置会抛错；standalone 能力不依赖档案，仍应回退。
    db.close();

    const result = await run(db, secrets, null, {
      capability: 'onboard.interview',
      input: ONBOARD_INPUT
    });

    expect(result.source).toBe('fallback');
    expect(result.errorCode).toBe('AI_UNKNOWN');
  });

  it('swallows ai_call_log write failures', async () => {
    const { db, profileId } = makeFixture();
    const secrets = makeTestSecrets();
    enableAi(db, secrets);
    db.exec('DROP TABLE ai_call_log');

    const result = await run(
      db,
      secrets,
      profileId,
      {
        capability: 'log.quickCapture',
        input: { text: '明天复习数学' },
        locator: {}
      },
      handlerOf(fakeFetch({ kind: 'note', title: '复习数学' })),
      0
    );

    expect(result.source).toBe('ai');
    db.close();
  });
});

describe('aiService schema-mismatch repair retry', () => {
  it('retries exactly once with a json repair message and logs both attempts', async () => {
    const { db, profileId } = makeFixture();
    const secrets = makeTestSecrets();
    enableAi(db, secrets);
    const sequence = sequenceFetch([
      { kind: 'not-a-kind', title: '记录' },
      { kind: 'note', title: '记录' }
    ]);

    const result = await run(
      db,
      secrets,
      profileId,
      {
        capability: 'log.quickCapture',
        input: { text: '记录' },
        locator: {}
      },
      sequence.fetch,
      0
    );

    expect(result.source).toBe('ai');
    expect(result.errorCode).toBeUndefined();
    expect(sequence.calls).toHaveBeenCalledTimes(2);

    const rows = callLogRows(db);
    expect(rows).toHaveLength(2);
    expect(rows[0]).toMatchObject({
      capability: 'log.quickCapture',
      ok: 0,
      error_code: 'AI_SCHEMA_MISMATCH'
    });
    expect(rows[1]).toMatchObject({
      capability: 'log.quickCapture',
      ok: 1,
      error_code: null
    });

    const first = requestMessages(sequence.bodies[0]);
    const second = requestMessages(sequence.bodies[1]);
    expect(second).toHaveLength(first.length + 1);
    expect(second.slice(0, first.length)).toEqual(first);
    const repair = second[second.length - 1];
    expect(repair.role).toBe('user');
    expect(repair.content).toContain('json');
    db.close();
  });

  it('falls back after two schema mismatches and reports the final code', async () => {
    const { db, profileId } = makeFixture();
    const secrets = makeTestSecrets();
    enableAi(db, secrets);
    const sequence = sequenceFetch([
      { kind: 'not-a-kind', title: '第一次' },
      { kind: 'still-not-a-kind', title: '第二次' }
    ]);

    const result = await run(
      db,
      secrets,
      profileId,
      {
        capability: 'log.quickCapture',
        input: { text: '记录' },
        locator: {}
      },
      sequence.fetch,
      0
    );

    expect(result.source).toBe('fallback');
    expect(result.errorCode).toBe('AI_SCHEMA_MISMATCH');
    expect(sequence.calls).toHaveBeenCalledTimes(2);

    const rows = callLogRows(db);
    expect(rows).toHaveLength(2);
    expect(rows[0]).toMatchObject({
      ok: 0,
      error_code: 'AI_SCHEMA_MISMATCH'
    });
    expect(rows[1]).toMatchObject({
      ok: 0,
      error_code: 'AI_SCHEMA_MISMATCH'
    });
    db.close();
  });

  it('does not retry non-schema transport failures', async () => {
    const { db, profileId } = makeFixture();
    const secrets = makeTestSecrets();
    enableAi(db, secrets);
    const fetchImpl = vi.fn(async () => {
      throw new Error('boom');
    });

    const result = await run(
      db,
      secrets,
      profileId,
      {
        capability: 'log.quickCapture',
        input: { text: '记录' },
        locator: {}
      },
      handlerOf(fetchImpl),
      0
    );

    expect(result.source).toBe('fallback');
    expect(result.errorCode).toBe('AI_NETWORK');
    expect(fetchImpl).toHaveBeenCalledTimes(1);

    const rows = callLogRows(db);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ ok: 0, error_code: 'AI_NETWORK' });
    db.close();
  });
});
