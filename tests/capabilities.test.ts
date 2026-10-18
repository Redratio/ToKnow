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
  QuickCaptureOut,
  type ConcretizeOutput
} from '../src/main/ai/capabilities/schemas';
import type { Capability } from '../src/main/ai/capabilities/types';
import type { FetchLike } from '../src/main/ai/modelAdapter';
import { getStudyDate } from '../src/shared/date';
import { insertMaterial } from '../src/main/repositories/materialRepo';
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
  'onboard.interview': { answers: ['有实验课', '数学最没底', '去年学过'] },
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
    expect(rows).toHaveLength(3);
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

    // 日志列里绝不出现请求或响应正文。
    expect(JSON.stringify(rows)).not.toContain('SECRET_RESPONSE_BODY');
    expect(JSON.stringify(rows)).not.toContain('SECRET_TASK_NOTE');

    db.close();
  });
});
