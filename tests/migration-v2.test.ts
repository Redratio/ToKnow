import Database from 'better-sqlite3';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { createDb } from '../src/main/db/connection';
import { migrate } from '../src/main/db/migrate';

interface UpgradedProfileRow {
  daily_capacity_min: number;
  intensity: string;
  capacity_source: string;
  weekly_target_days: number;
  capacity_confidence: number;
}

interface UpgradedTaskRow {
  id: string;
  specificity: string;
  material_id: string | null;
  material_ref: string | null;
  done_criteria: string | null;
}

describe('migration v2', () => {
  it('upgrades a v1 database without losing rows', () => {
    const dir = mkdtempSync(path.join(tmpdir(), 'toknow-mig-'));
    const db = new Database(path.join(dir, 'v1.db'));
    db.pragma('foreign_keys = ON');
    db.pragma('user_version = 1');
    // A real v1 database has the full INIT_SQL schema. This fixture keeps only
    // the tables touched by v2, but they must exist before ALTER TABLE runs.
    db.exec(`
      CREATE TABLE study_profile (
        id TEXT PRIMARY KEY, name TEXT NOT NULL, exam_date TEXT NOT NULL,
        daily_capacity_min INTEGER NOT NULL, timezone TEXT NOT NULL DEFAULT 'Asia/Shanghai',
        active INTEGER NOT NULL DEFAULT 1, created_at INTEGER NOT NULL,
        updated_at INTEGER NOT NULL, deleted_at INTEGER, device_id TEXT NOT NULL);
      CREATE TABLE subject (id TEXT PRIMARY KEY);
      CREATE TABLE task (id TEXT PRIMARY KEY, profile_id TEXT NOT NULL);
    `);
    db.prepare(`INSERT INTO study_profile VALUES
      ('p1','A','2026-12-19',480,'Asia/Shanghai',1,1,1,NULL,'local')`).run();
    db.prepare(`INSERT INTO task (id, profile_id) VALUES ('t1', 'p1')`).run();

    migrate(db);

    const row = db
      .prepare('SELECT * FROM study_profile WHERE id = ?')
      .get('p1') as UpgradedProfileRow;
    expect(row.daily_capacity_min).toBe(480);
    expect(row.intensity).toBe('standard');
    expect(row.capacity_source).toBe('user');
    expect(row.weekly_target_days).toBe(6);
    expect(row.capacity_confidence).toBe(0.5);

    const task = db
      .prepare('SELECT * FROM task WHERE id = ?')
      .get('t1') as UpgradedTaskRow;
    expect(task.id).toBe('t1');
    expect(task.specificity).toBe('coarse');
    expect(task.material_id).toBeNull();
    expect(task.material_ref).toBeNull();
    // v3: 旧任务没有完成标准，列为 NULL 且可以正常写入。
    expect(task.done_criteria).toBeNull();
    db.prepare("UPDATE task SET done_criteria = '能复述极限定义' WHERE id = 't1'").run();
    expect(
      (
        db.prepare('SELECT done_criteria FROM task WHERE id = ?').get('t1') as {
          done_criteria: string | null;
        }
      ).done_criteria
    ).toBe('能复述极限定义');

    expect(db.pragma('user_version', { simple: true })).toBe(3);
    expect(
      db
        .prepare(
          "SELECT name FROM sqlite_master WHERE type='table' AND name='material'"
        )
        .get()
    ).toBeDefined();
    expect(
      db
        .prepare(
          "SELECT name FROM sqlite_master WHERE type='table' AND name='task_step'"
        )
        .get()
    ).toBeDefined();
    expect(
      db
        .prepare(
          "SELECT name FROM sqlite_master WHERE type='table' AND name='ai_call_log'"
        )
        .get()
    ).toBeDefined();
    db.close();
  });

  it('upgrades a v2 database containing a full task row to v3', () => {
    const db = new Database(':memory:');
    db.pragma('foreign_keys = ON');
    db.pragma('user_version = 2');
    // v2 的 task 已经包含 material_id / material_ref / specificity，
    // 只缺 v3 的 done_criteria。
    db.exec(`
      CREATE TABLE task (
        id TEXT PRIMARY KEY,
        profile_id TEXT NOT NULL,
        title TEXT NOT NULL,
        type TEXT NOT NULL,
        planned_min INTEGER NOT NULL,
        actual_min INTEGER,
        scheduled_date TEXT NOT NULL,
        status TEXT NOT NULL DEFAULT 'todo',
        priority_score REAL NOT NULL DEFAULT 0,
        is_mainline INTEGER NOT NULL DEFAULT 0,
        source TEXT NOT NULL DEFAULT 'plan',
        locked INTEGER NOT NULL DEFAULT 0,
        notes TEXT,
        material_id TEXT,
        material_ref TEXT,
        specificity TEXT NOT NULL DEFAULT 'coarse',
        created_at INTEGER NOT NULL,
        updated_at INTEGER NOT NULL,
        deleted_at INTEGER,
        device_id TEXT NOT NULL
      );
    `);
    db.prepare(
      `INSERT INTO task
        (id, profile_id, title, type, planned_min, actual_min, scheduled_date,
         status, priority_score, is_mainline, source, locked, notes,
         material_id, material_ref, specificity, created_at, updated_at,
         deleted_at, device_id)
       VALUES ('task-v2', 'p1', 'v2 任务', 'study', 45, 40, '2026-10-18',
               'done', 1.5, 1, 'manual', 0, '旧备注',
               'mat-1', '第 1 章', 'concrete', 100, 200, NULL, 'local')`
    ).run();

    migrate(db);

    expect(db.pragma('user_version', { simple: true })).toBe(3);
    const columns = db
      .prepare("PRAGMA table_info('task')")
      .all() as { name: string }[];
    expect(columns.map((column) => column.name)).toContain('done_criteria');

    const row = db
      .prepare('SELECT * FROM task WHERE id = ?')
      .get('task-v2') as UpgradedTaskRow & {
      title: string;
      planned_min: number;
      actual_min: number | null;
      status: string;
      notes: string | null;
      specificity: string;
    };
    expect(row.done_criteria).toBeNull();
    expect(row.title).toBe('v2 任务');
    expect(row.planned_min).toBe(45);
    expect(row.actual_min).toBe(40);
    expect(row.status).toBe('done');
    expect(row.notes).toBe('旧备注');
    expect(row.material_id).toBe('mat-1');
    expect(row.material_ref).toBe('第 1 章');
    expect(row.specificity).toBe('concrete');
    db.close();
  });

  it('is idempotent', () => {
    const dir = mkdtempSync(path.join(tmpdir(), 'toknow-mig-'));
    const db = createDb(path.join(dir, 'a.db'));
    migrate(db);
    migrate(db);
    expect(db.pragma('user_version', { simple: true })).toBe(3);
    db.close();
  });
});
