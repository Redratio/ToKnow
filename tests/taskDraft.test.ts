import type Database from 'better-sqlite3';
import { describe, expect, it, vi } from 'vitest';
import { buildContext } from '../src/main/ai/aiContext';
import { buildRuleDraft } from '../src/main/ai/capabilities/concretizeRule';
import { ConcretizeOut } from '../src/main/ai/capabilities/schemas';
import { saveAiSettings } from '../src/main/ai/aiService';
import type { FetchLike } from '../src/main/ai/modelAdapter';
import { createHandlers } from '../src/main/ipc';
import { getStudyDate } from '../src/shared/date';
import { insertMaterial } from '../src/main/repositories/materialRepo';
import { insertProfile } from '../src/main/repositories/profileRepo';
import {
  getTaskById,
  insertTask,
  linkTaskNode
} from '../src/main/repositories/taskRepo';
import { insertSteps, listSteps } from '../src/main/repositories/taskStepRepo';
import { applyDebrief, concretizeTask, confirmTaskDraft, debriefTask } from '../src/main/services/taskDraftService';
import { getTodayView, appendDailyLogNote } from '../src/main/services/todayService';
import { generateDailyPlan } from '../src/main/services/planService';
import { seedTargetTree } from '../src/main/seed/targetTree';
import type { Task } from '../src/shared/types';
import { upsertDailyLog } from '../src/main/repositories/dailyLogRepo';
import {
  insertTestNode,
  insertTestProfile,
  makeTestDb
} from './helpers/db';
import { makeTestSecrets } from './helpers/secrets';

const NOW = Date.parse('2026-10-18T12:00:00+08:00');
const TODAY = '2026-10-18';

function makeTask(db: Database.Database, overrides: Partial<Task> = {}): Task {
  return {
    id: 'task-1',
    profileId: 'profile-test',
    title: '粗任务',
    type: 'study',
    plannedMin: 45,
    actualMin: null,
    scheduledDate: TODAY,
    status: 'todo',
    priorityScore: 0,
    isMainline: true,
    source: 'manual',
    locked: false,
    notes: null,
    materialId: null,
    materialRef: null,
    specificity: 'coarse',
    doneCriteria: null,
    createdAt: NOW,
    updatedAt: NOW,
    ...overrides
  };
}

function fixture() {
  const db = makeTestDb();
  insertTestProfile(db);
  const nodeId = insertTestNode(db, 'profile-test', 'math');
  insertMaterial(db, {
    id: 'mat-math',
    profileId: 'profile-test',
    subjectId: 'subject-math',
    title: '《数学 1000 题》',
    kind: 'question_bank',
    edition: null,
    note: null,
    active: true
  });
  const task = makeTask(db, { materialId: 'mat-math', materialRef: '第 1 章' });
  insertTask(db, task);
  linkTaskNode(db, task.id, nodeId);
  return { db, nodeId, task };
}

function fakeFetch(content: unknown): FetchLike {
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
  })) as unknown as FetchLike;
}

function enableAi(db: Database.Database, secrets: ReturnType<typeof makeTestSecrets>) {
  saveAiSettings(db, secrets, {
    enabled: true,
    baseUrl: 'https://api.test/v1',
    model: 'test-model',
    apiKey: 'sk-test-1234'
  });
}

const validDraft = {
  title: '完成第 1 章 1–10 题',
  materialId: 'mat-math' as string | null,
  materialRef: '第 1 章 1–10 题',
  plannedMin: 45,
  steps: [
    { text: '先做 1–5 题', plannedMin: 25 },
    { text: '对答案并记录错因', plannedMin: 20 }
  ],
  doneCriteria: '能独立完成 8/10 题',
  specificity: 'concrete' as const
};

describe('buildRuleDraft', () => {
  it('uses the node subject material and stays a coarse draft', () => {
    const { db, nodeId, task } = fixture();
    const context = buildContext(db, 'profile-test', {
      taskId: task.id,
      nodeId
    });
    const draft = buildRuleDraft(context, {});

    expect(draft.title).toContain('《数学 1000 题》');
    expect(draft.title).toContain('节点 math');
    expect(draft.plannedMin).toBeGreaterThanOrEqual(10);
    expect(draft.plannedMin).toBeLessThanOrEqual(120);
    expect(draft.specificity).toBe('coarse');
    expect(draft.materialId).toBe('mat-math');
    expect(ConcretizeOut.safeParse(draft).success).toBe(true);
    db.close();
  });

  it('falls back to the first material when no subject matches', () => {
    const { db, nodeId, task } = fixture();
    const context = buildContext(db, 'profile-test', {
      taskId: task.id,
      nodeId
    });
    const draft = buildRuleDraft(
      {
        ...context,
        node: undefined,
        task: context.task
          ? { ...context.task, materialId: null }
          : undefined
      },
      {}
    );
    expect(draft.materialId).toBe('mat-math');
    db.close();
  });
});

describe('concretizeTask', () => {
  it('nulls an unknown materialId and does not write task or steps', async () => {
    const { db, task } = fixture();
    const secrets = makeTestSecrets();
    enableAi(db, secrets);

    const before = getTaskById(db, task.id, 'profile-test');
    const result = await concretizeTask(
      db,
      secrets,
      'profile-test',
      task.id,
      fakeFetch({
        title: 'AI 草稿',
        materialId: 'ghost-material',
        materialRef: '第 2 章',
        plannedMin: 50,
        steps: [{ text: '做题', plannedMin: 50 }],
        doneCriteria: '能讲清思路',
        rationale: '测试',
        suggestedMaterial: {
          title: '补充练习册',
          kind: 'question_bank'
        }
      })
    );

    expect(result.source).toBe('ai');
    expect(result.output.materialId).toBeNull();
    expect(result.output.suggestedMaterial).toEqual({
      title: '补充练习册',
      kind: 'question_bank'
    });
    expect(ConcretizeOut.safeParse(result.output).success).toBe(true);
    expect(getTaskById(db, task.id, 'profile-test')).toEqual(before);
    expect(listSteps(db, task.id, 'profile-test')).toHaveLength(0);
    expect(
      (db.prepare('SELECT COUNT(*) AS c FROM task_step').get() as { c: number }).c
    ).toBe(0);
    db.close();
  });
});

describe('confirmTaskDraft', () => {
  it('writes the draft fields and replaces steps in order', () => {
    const { db, task } = fixture();
    insertSteps(db, task.id, [{ text: '旧步骤', plannedMin: 10 }], 'profile-test');

    const confirmed = confirmTaskDraft(
      db,
      'profile-test',
      { taskId: task.id, draft: validDraft },
      NOW + 1_000
    );

    expect(confirmed.materialRef).toBe('第 1 章 1–10 题');
    expect(confirmed.specificity).toBe('concrete');
    expect(confirmed.doneCriteria).toBe('能独立完成 8/10 题');
    expect(confirmed.title).toBe(validDraft.title);
    expect(confirmed.steps?.map((step) => step.text)).toEqual([
      '先做 1–5 题',
      '对答案并记录错因'
    ]);
    expect(
      listSteps(db, task.id, 'profile-test').map((step) => step.orderIndex)
    ).toEqual([0, 1]);
    db.close();
  });

  it('rejects a material from another profile without writing', () => {
    const { db, task } = fixture();
    insertProfile(db, {
      id: 'profile-other',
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
    insertTestNode(db, 'profile-other', '825');
    insertMaterial(db, {
      id: 'mat-other',
      profileId: 'profile-other',
      subjectId: 'subject-825',
      title: '别人的资料',
      kind: 'book',
      edition: null,
      note: null,
      active: true
    });

    expect(() =>
      confirmTaskDraft(
        db,
        'profile-test',
        {
          taskId: task.id,
          draft: { ...validDraft, materialId: 'mat-other' }
        },
        NOW
      )
    ).toThrow('MATERIAL_NOT_FOUND');

    expect(getTaskById(db, task.id, 'profile-test')).toMatchObject({
      title: '粗任务',
      specificity: 'coarse'
    });
    expect(listSteps(db, task.id, 'profile-test')).toHaveLength(0);
    db.close();
  });

  it('rejects out-of-range minutes and step counts', () => {
    const { db, task } = fixture();
    const tooLong = {
      ...validDraft,
      plannedMin: 181
    };
    expect(() =>
      confirmTaskDraft(
        db,
        'profile-test',
        { taskId: task.id, draft: tooLong },
        NOW
      )
    ).toThrow('INVALID_TASK_DRAFT:plannedMin');

    const tooManySteps = {
      ...validDraft,
      steps: Array.from({ length: 7 }, (_, index) => ({
        text: `步骤 ${index}`,
        plannedMin: 5
      }))
    };
    expect(() =>
      confirmTaskDraft(
        db,
        'profile-test',
        { taskId: task.id, draft: tooManySteps },
        NOW
      )
    ).toThrow('INVALID_TASK_DRAFT:steps');

    expect(getTaskById(db, task.id, 'profile-test')?.specificity).toBe('coarse');
    db.close();
  });

  it('rejects a task that is already done before writing', () => {
    const { db, task } = fixture();
    db.prepare("UPDATE task SET status = 'done' WHERE id = ?").run(task.id);

    expect(() =>
      confirmTaskDraft(
        db,
        'profile-test',
        { taskId: task.id, draft: validDraft },
        NOW + 1_000
      )
    ).toThrow('TASK_ALREADY_DONE');

    expect(getTaskById(db, task.id, 'profile-test')).toMatchObject({
      title: '粗任务',
      specificity: 'coarse',
      status: 'done'
    });
    expect(listSteps(db, task.id, 'profile-test')).toHaveLength(0);
    db.close();
  });
});

describe('debriefTask / applyDebrief', () => {
  it('classifies a blocked reflection with the rule fallback', async () => {
    const { db, task } = fixture();
    const secrets = makeTestSecrets();

    const result = await debriefTask(
      db,
      secrets,
      'profile-test',
      task.id,
      '时间来不及，最后两道没写完'
    );

    expect(result.source).toBe('fallback');
    expect(result.output.blockerType).toBe('time');
    expect(result.output.nextAction).toBeTruthy();
    db.close();
  });

  it('updates the latest evidence meta and keeps nextAction out of AI context', () => {
    const { db, nodeId, task } = fixture();
    db.prepare(
      `INSERT INTO evidence
        (id, node_id, task_id, kind, performance, expected, weight, meta_json, created_at)
       VALUES ('ev-old', ?, ?, 'task_completion', 0.5, 0, 0.5, NULL, 100),
              ('ev-new', ?, ?, 'task_completion', 0.8, 0, 0.5,
               '{"performance":0.8,"source":"completion"}', 200)`
    ).run(nodeId, task.id, nodeId, task.id);

    const sentinel = '下一步：重做 1–5 题并检查符号';
    const updated = applyDebrief(
      db,
      'profile-test',
      { taskId: task.id, blockerType: 'calculation', nextAction: sentinel },
      NOW + 1_000
    );

    expect(updated.notes).toBe(sentinel);
    const rows = db
      .prepare(
        'SELECT id, meta_json FROM evidence WHERE task_id = ? ORDER BY created_at'
      )
      .all(task.id) as { id: string; meta_json: string | null }[];
    expect(rows[0].meta_json).toBeNull();
    // 合并而不是替换：既有 performance/source 必须保留。
    expect(JSON.parse(rows[1].meta_json!)).toEqual({
      performance: 0.8,
      source: 'completion',
      blockerType: 'calculation'
    });

    const context = buildContext(db, 'profile-test', {
      taskId: task.id,
      nodeId
    });
    expect(JSON.stringify(context)).not.toContain(sentinel);
    db.close();
  });

  it('does not add notes when nextAction is null or empty', () => {
    const { db, task } = fixture();
    applyDebrief(
      db,
      'profile-test',
      { taskId: task.id, blockerType: 'none', nextAction: null },
      NOW + 1_000
    );
    expect(getTaskById(db, task.id, 'profile-test')?.notes).toBeNull();
    db.close();
  });

  it('clears an existing note when the confirmed nextAction is empty', () => {
    const { db, task } = fixture();
    db.prepare("UPDATE task SET notes = '旧建议' WHERE id = ?").run(task.id);

    applyDebrief(
      db,
      'profile-test',
      { taskId: task.id, blockerType: 'none', nextAction: '   ' },
      NOW + 1_000
    );

    expect(getTaskById(db, task.id, 'profile-test')?.notes).toBeNull();
    db.close();
  });

  it('starts from an empty meta object when existing JSON is malformed', () => {
    const { db, nodeId, task } = fixture();
    db.prepare(
      `INSERT INTO evidence
        (id, node_id, task_id, kind, performance, expected, weight, meta_json, created_at)
       VALUES ('ev-broken', ?, ?, 'task_completion', 0.8, 0, 0.5, '{oops', 100)`
    ).run(nodeId, task.id);

    applyDebrief(
      db,
      'profile-test',
      { taskId: task.id, blockerType: 'time', nextAction: null },
      NOW + 1_000
    );

    const row = db
      .prepare("SELECT meta_json FROM evidence WHERE id = 'ev-broken'")
      .get() as { meta_json: string };
    expect(JSON.parse(row.meta_json)).toEqual({ blockerType: 'time' });
    db.close();
  });

  it('rolls back the evidence meta update when the notes write fails', () => {
    const { db, nodeId, task } = fixture();
    db.prepare(
      `INSERT INTO evidence
        (id, node_id, task_id, kind, performance, expected, weight, meta_json, created_at)
       VALUES ('ev-atomic', ?, ?, 'task_completion', 0.8, 0, 0.5,
               '{"performance":0.8}', 100)`
    ).run(nodeId, task.id);
    db.exec(
      `CREATE TRIGGER fail_task_notes
       BEFORE UPDATE ON task
       WHEN NEW.id = 'task-1'
       BEGIN SELECT RAISE(ABORT, 'forced notes failure'); END;`
    );

    expect(() =>
      applyDebrief(
        db,
        'profile-test',
        { taskId: task.id, blockerType: 'state', nextAction: '重做错题' },
        NOW + 1_000
      )
    ).toThrow('forced notes failure');

    const row = db
      .prepare("SELECT meta_json FROM evidence WHERE id = 'ev-atomic'")
      .get() as { meta_json: string };
    expect(JSON.parse(row.meta_json)).toEqual({ performance: 0.8 });
    expect(getTaskById(db, task.id, 'profile-test')?.notes).toBeNull();
    db.close();
  });
});

describe('appendDailyLogNote', () => {
  it('appends lines while preserving check-in values', () => {
    const { db } = fixture();
    upsertDailyLog(
      db,
      'profile-test',
      {
        date: TODAY,
        sleepHours: 7,
        energy: 4,
        mood: 3,
        focusSelf: 5,
        note: null
      },
      NOW
    );

    appendDailyLogNote(db, 'profile-test', '第一行', NOW + 1_000);
    const result = appendDailyLogNote(db, 'profile-test', '第二行', NOW + 2_000);

    expect(result.note).toBe('第一行\n第二行');
    expect(result.sleepHours).toBe(7);
    expect(result.energy).toBe(4);
    expect(result.mood).toBe(3);
    expect(result.focusSelf).toBe(5);
    db.close();
  });

  it('creates a log when none exists', () => {
    const { db } = fixture();
    const result = appendDailyLogNote(db, 'profile-test', '只有原文', NOW);
    expect(result.note).toBe('只有原文');
    expect(result.sleepHours).toBeNull();
    expect(result.energy).toBeNull();
    expect(result.mood).toBeNull();
    expect(result.focusSelf).toBeNull();
    db.close();
  });
});

describe('appendNote IPC contract', () => {
  it('returns the appended note with check-in metrics intact', () => {
    const db = makeTestDb();
    insertTestProfile(db);
    const today = getStudyDate(new Date());
    upsertDailyLog(
      db,
      'profile-test',
      {
        date: today,
        sleepHours: 7,
        energy: 4,
        mood: 3,
        focusSelf: 5,
        note: '旧笔记'
      },
      NOW
    );
    const handlers = createHandlers({
      db,
      dbPath: ':memory:',
      backupDir: 'C:/tmp/toknow-test',
      version: '0.1.0',
      secrets: makeTestSecrets()
    });

    const log = handlers.appendNote({ text: '复盘原文' });
    expect(log.note).toBe('旧笔记\n复盘原文');
    expect(log.sleepHours).toBe(7);
    expect(log.energy).toBe(4);
    expect(log.mood).toBe(3);
    expect(log.focusSelf).toBe(5);
    db.close();
  });
});

describe('getTodayView steps', () => {
  it('attaches ordered steps to the mainline task', () => {
    const db = makeTestDb();
    insertTestProfile(db);
    seedTargetTree(db, 'profile-test');
    const plan = generateDailyPlan(db, 'profile-test', TODAY, NOW);
    expect(plan.mainline).not.toBeNull();
    insertSteps(
      db,
      plan.mainline!.id,
      [
        { text: '第一步', plannedMin: 10 },
        { text: '第二步', plannedMin: 5 }
      ],
      'profile-test'
    );

    const view = getTodayView(db, 'profile-test', TODAY, NOW);
    expect(view.plan.mainline?.steps?.map((step) => step.text)).toEqual([
      '第一步',
      '第二步'
    ]);
    db.close();
  });
});
