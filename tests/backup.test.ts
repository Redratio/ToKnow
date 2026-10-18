import Database from 'better-sqlite3';
import {
  existsSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  statSync
} from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { saveAiSettings } from '../src/main/ai/aiService';
import { createDb } from '../src/main/db/connection';
import { upsertDailyLog } from '../src/main/repositories/dailyLogRepo';
import { insertMaterial } from '../src/main/repositories/materialRepo';
import { insertTask } from '../src/main/repositories/taskRepo';
import { insertSteps } from '../src/main/repositories/taskStepRepo';
import { seedTargetTree } from '../src/main/seed/targetTree';
import { exportBackup } from '../src/main/services/backupService';
import type { Task } from '../src/shared/types';
import {
  insertTestNode,
  insertTestProfile
} from './helpers/db';
import { makeTestSecrets } from './helpers/secrets';

function makeTask(overrides: Partial<Task> & Pick<Task, 'id' | 'profileId'>): Task {
  const nowMs = Date.parse('2026-10-18T12:00:00+08:00');
  return {
    title: '任务',
    type: 'study',
    plannedMin: 30,
    actualMin: null,
    scheduledDate: '2026-10-18',
    status: 'todo',
    priorityScore: 0,
    isMainline: false,
    source: 'manual',
    locked: false,
    notes: null,
    materialId: null,
    materialRef: null,
    specificity: 'coarse',
    doneCriteria: null,
    createdAt: nowMs,
    updatedAt: nowMs,
    ...overrides
  };
}

describe('exportBackup', () => {
  it('writes a database copy and a json export', async () => {
    const dir = mkdtempSync(path.join(tmpdir(), 'toknow-'));
    const db = createDb(path.join(dir, 'toknow.db'));
    insertTestProfile(db);
    seedTargetTree(db, 'profile-test');

    const result = await exportBackup(db, dir, new Date('2026-10-18T22:30:00+08:00'));
    expect(existsSync(result.dbPath)).toBe(true);
    expect(existsSync(result.jsonPath)).toBe(true);

    const json = JSON.parse(readFileSync(result.jsonPath, 'utf8')) as {
      profile: { name: string };
      subjects: unknown[];
    };
    expect(json.profile.name).toBe('测试用户');
    expect(json.subjects).toHaveLength(4);

    db.close();
  });

  it('never exports journal notes, but the database copy keeps them', async () => {
    const dir = mkdtempSync(path.join(tmpdir(), 'toknow-'));
    const db = createDb(path.join(dir, 'toknow.db'));
    insertTestProfile(db);
    upsertDailyLog(
      db,
      'profile-test',
      {
        date: '2026-10-18',
        sleepHours: 7,
        energy: 4,
        mood: 3,
        focusSelf: 4,
        note: '今天很焦虑'
      },
      Date.parse('2026-10-18T22:00:00+08:00')
    );

    const result = await exportBackup(db, dir, new Date('2026-10-18T22:30:00+08:00'));
    const raw = readFileSync(result.jsonPath, 'utf8');
    const json = JSON.parse(raw) as { dailyLogs: { note: string | null }[] };
    expect(json.dailyLogs[0].note).toBeNull();
    expect(raw).not.toContain('今天很焦虑');
    db.close();

    const copy = new Database(result.dbPath, { readonly: true });
    const row = copy
      .prepare('SELECT note FROM daily_log WHERE profile_id = ?')
      .get('profile-test') as { note: string | null };
    expect(row.note).toBe('今天很焦虑');
    copy.close();
  });

  it('redacts task notes from the JSON export while the database copy keeps them', async () => {
    const dir = mkdtempSync(path.join(tmpdir(), 'toknow-'));
    const db = createDb(path.join(dir, 'toknow.db'));
    insertTestProfile(db);
    insertTask(
      db,
      makeTask({
        id: 'task-note',
        profileId: 'profile-test',
        title: '有备注的任务',
        notes: 'SENTINEL_TASK_NOTE_7f3a'
      })
    );

    const result = await exportBackup(db, dir, new Date('2026-10-18T22:30:00+08:00'));
    const raw = readFileSync(result.jsonPath, 'utf8');
    const json = JSON.parse(raw) as { tasks: { id: string; notes: string | null }[] };
    expect(json.tasks).toHaveLength(1);
    expect(json.tasks[0].notes).toBeNull();
    expect(raw).not.toContain('SENTINEL_TASK_NOTE_7f3a');
    db.close();

    const copy = new Database(result.dbPath, { readonly: true });
    const row = copy
      .prepare('SELECT notes FROM task WHERE id = ?')
      .get('task-note') as { notes: string | null };
    expect(row.notes).toBe('SENTINEL_TASK_NOTE_7f3a');
    copy.close();
  });

  it('exports only the active profile tasks, states and daily logs', async () => {
    const dir = mkdtempSync(path.join(tmpdir(), 'toknow-'));
    const db = createDb(path.join(dir, 'toknow.db'));
    insertTestProfile(db, 'profile-a');
    seedTargetTree(db, 'profile-a');
    db.prepare('UPDATE study_profile SET active = 0, created_at = 1 WHERE id = ?').run(
      'profile-a'
    );
    insertTestProfile(db, 'profile-b');
    db.prepare('UPDATE study_profile SET created_at = 2 WHERE id = ?').run(
      'profile-b'
    );

    insertTask(db, makeTask({ id: 'task-a', profileId: 'profile-a', title: 'A 的任务' }));
    insertTask(db, makeTask({ id: 'task-b', profileId: 'profile-b', title: 'B 的任务' }));
    db.prepare(
      `INSERT INTO user_node_state
        (profile_id, node_id, self_rating, mastery, confidence,
         last_studied_at, next_review_at, review_count, updated_by, updated_at)
       VALUES (?, ?, 0, 1, 0.5, NULL, NULL, 1, 'self', ?)`
    ).run('profile-b', 'node_0_0_0', Date.now());
    upsertDailyLog(
      db,
      'profile-a',
      { date: '2026-10-18', sleepHours: 7, energy: 3, mood: 3, focusSelf: 3, note: 'A 日记' },
      Date.now()
    );
    upsertDailyLog(
      db,
      'profile-b',
      { date: '2026-10-18', sleepHours: 6, energy: 4, mood: 4, focusSelf: 4, note: 'B 日记' },
      Date.now()
    );

    const result = await exportBackup(db, dir, new Date('2026-10-18T22:30:00+08:00'));
    const raw = readFileSync(result.jsonPath, 'utf8');
    const json = JSON.parse(raw) as {
      profile: { id: string };
      subjects: { code: string }[];
      nodes: { title: string }[];
      tasks: { id: string }[];
      states: { nodeId: string }[];
      dailyLogs: { note: string | null }[];
    };

    expect(json.profile.id).toBe('profile-b');
    // profile-a 的种子科目/节点不能泄漏到 profile-b 的导出里。
    expect(json.subjects).toHaveLength(0);
    expect(json.nodes).toHaveLength(0);
    expect(raw).not.toContain('高等数学');
    expect(raw).not.toContain('函数、极限与连续');
    expect(json.tasks.map((task) => task.id)).toEqual(['task-b']);
    expect(json.states).toHaveLength(1);
    expect(json.states[0].nodeId).toBe('node_0_0_0');
    expect(json.dailyLogs).toHaveLength(1);
    expect(json.dailyLogs[0].note).toBeNull();
    db.close();
  });

  it('exports materials and task steps without leaking keys or ai_call_log', async () => {
    const dir = mkdtempSync(path.join(tmpdir(), 'toknow-'));
    const db = createDb(path.join(dir, 'toknow.db'));
    try {
      insertTestProfile(db);
      insertTestNode(db, 'profile-test', 'bak');
      insertTestProfile(db, 'profile-other');
      insertTestNode(db, 'profile-other', 'other');
      // 第二个档案必须退出 active 竞争，否则同一毫秒内 created_at 排序可能让它
      // 成为 getActiveProfile 的结果，导致本测试间歇性丢失 profile-test fixture。
      db.prepare(
        'UPDATE study_profile SET active = 0, created_at = 1 WHERE id = ?'
      ).run('profile-other');

      const apiKey = 'sk-SENTINEL-PLAINTEXT-9f2c';
      const cipherSentinel = Buffer.from(apiKey, 'utf8').toString('base64');
      saveAiSettings(db, makeTestSecrets(), {
        enabled: true,
        baseUrl: 'https://api.test/v1',
        model: 'test-model',
        apiKey
      });
      db.prepare(
        `INSERT INTO ai_call_log
          (id, capability, model, duration_ms, ok, error_code, created_at)
         VALUES ('log-1', 'log.quickCapture', 'test-model', 5, 1, NULL, ?)`
      ).run(Date.now());

      insertMaterial(db, {
        id: 'mat-bak',
        profileId: 'profile-test',
        subjectId: 'subject-bak',
        title: '备份资料',
        kind: 'book',
        edition: '2026 版',
        note: '资料备注',
        active: false
      });
      // 另一档案的资料与已软删除的资料都不能出现在默认导出里。
      insertMaterial(db, {
        id: 'mat-other',
        profileId: 'profile-other',
        subjectId: 'subject-other',
        title: '别人的资料',
        kind: 'book',
        edition: null,
        note: '别人的备注',
        active: true
      });
      insertMaterial(db, {
        id: 'mat-deleted',
        profileId: 'profile-test',
        subjectId: 'subject-bak',
        title: '已删除资料',
        kind: 'book',
        edition: null,
        note: '已删除备注',
        active: true
      });
      db.prepare('UPDATE material SET deleted_at = ? WHERE id = ?').run(
        Date.now(),
        'mat-deleted'
      );
      insertTask(
        db,
        makeTask({
          id: 'task-bak',
          profileId: 'profile-test',
          title: '步骤任务',
          materialId: 'mat-bak',
          notes: 'SENTINEL_TASK_NOTE_BAK'
        })
      );
      const steps = insertSteps(
        db,
        'task-bak',
        [
          { text: '步骤一', plannedMin: 10 },
          { text: '步骤二', plannedMin: 20 }
        ],
        'profile-test'
      );
      db.prepare('UPDATE task_step SET done = 1, done_at = ? WHERE id = ?').run(
        123,
        steps[0].id
      );
      upsertDailyLog(
        db,
        'profile-test',
        {
          date: '2026-10-18',
          sleepHours: 7,
          energy: 3,
          mood: 3,
          focusSelf: 3,
          note: 'SENTINEL_DAILY_NOTE_BAK'
        },
        Date.now()
      );

      // 已软删除任务与另一档案的步骤都不应出现在导出里。
      insertTask(
        db,
        makeTask({ id: 'task-deleted', profileId: 'profile-test', title: '已删除' })
      );
      insertSteps(db, 'task-deleted', [{ text: '不应导出', plannedMin: 5 }], 'profile-test');
      db.prepare('UPDATE task SET deleted_at = ? WHERE id = ?').run(
        Date.now(),
        'task-deleted'
      );
      insertTask(
        db,
        makeTask({ id: 'task-other', profileId: 'profile-other', title: '别人的任务' })
      );
      insertSteps(db, 'task-other', [{ text: '别人的步骤', plannedMin: 5 }], 'profile-other');

      const result = await exportBackup(
        db,
        dir,
        new Date('2026-10-18T22:30:00+08:00')
      );
      const raw = readFileSync(result.jsonPath, 'utf8');
      const payload = JSON.parse(raw) as {
        tasks: { notes: string | null }[];
        dailyLogs: { note: string | null }[];
        materials: {
          id: string;
          subjectId: string;
          title: string;
          kind: string;
          edition: string | null;
          note: string | null;
          active: boolean;
        }[];
        taskSteps: {
          id: string;
          taskId: string;
          orderIndex: number;
          text: string;
          plannedMin: number;
          done: boolean;
          doneAt: number | null;
        }[];
      };
      const serialized = JSON.stringify(payload);

      expect(payload.materials).toHaveLength(1);
      expect(payload.materials[0]).toMatchObject({
        id: 'mat-bak',
        subjectId: 'subject-bak',
        title: '备份资料',
        kind: 'book',
        edition: '2026 版',
        note: null,
        active: false
      });

      expect(payload.taskSteps.map((step) => step.text)).toEqual([
        '步骤一',
        '步骤二'
      ]);
      expect(payload.taskSteps[0]).toMatchObject({
        taskId: 'task-bak',
        orderIndex: 0,
        plannedMin: 10,
        done: true,
        doneAt: 123
      });
      expect(payload.taskSteps[1]).toMatchObject({
        orderIndex: 1,
        done: false,
        doneAt: null
      });
      expect(serialized).not.toContain('不应导出');
      expect(serialized).not.toContain('别人的步骤');
      expect(serialized).not.toContain('资料备注');
      expect(serialized).not.toContain('别人的资料');
      expect(serialized).not.toContain('别人的备注');
      expect(serialized).not.toContain('已删除资料');
      expect(serialized).not.toContain('已删除备注');
      expect(serialized).not.toContain('api.test');
      expect(serialized).not.toContain('test-model');
      expect(serialized).not.toContain('log.quickCapture');

      expect(payload.tasks[0].notes).toBeNull();
      expect(payload.dailyLogs[0].note).toBeNull();
      expect(serialized).not.toContain('SENTINEL_TASK_NOTE_BAK');
      expect(serialized).not.toContain('SENTINEL_DAILY_NOTE_BAK');

      expect(serialized).not.toContain(cipherSentinel);
      expect(serialized).not.toContain(apiKey);
      expect(serialized).not.toContain('keyCipher');
      expect(serialized).not.toContain('apiKey');
      expect(serialized).not.toContain('ai_call_log');

      expect(existsSync(result.dbPath)).toBe(true);
      expect(statSync(result.dbPath).size).toBeGreaterThan(0);

      // `.db` 副本保留完整的加密密钥与调用日志；JSON 默认导出不含它们。
      const copy = new Database(result.dbPath, { readonly: true });
      const stored = copy
        .prepare("SELECT value_json FROM setting WHERE key = 'ai.keyCipher'")
        .get() as { value_json: string };
      expect(stored.value_json).toContain('enc:');
      expect(stored.value_json).not.toContain(apiKey);
      expect(
        (
          copy.prepare('SELECT COUNT(*) AS n FROM ai_call_log').get() as {
            n: number;
          }
        ).n
      ).toBe(1);
      const materialCopy = copy
        .prepare('SELECT note FROM material WHERE id = ?')
        .get('mat-bak') as { note: string | null };
      expect(materialCopy.note).toBe('资料备注');
      copy.close();
    } finally {
      db.close();
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
