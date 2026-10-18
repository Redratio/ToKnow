import type Database from 'better-sqlite3';
import { describe, expect, it } from 'vitest';
import { insertTask } from '../src/main/repositories/taskRepo';
import { getStatsOverview } from '../src/main/services/statsService';
import type { Task } from '../src/shared/types';
import {
  insertTestNode,
  insertTestProfile,
  makeTestDb
} from './helpers/db';

function addTask(
  db: Database.Database,
  id: string,
  date: string,
  overrides: Partial<Task> = {}
): void {
  const task: Task = {
    id,
    profileId: 'profile-test',
    title: id,
    type: 'study',
    plannedMin: 45,
    actualMin: null,
    scheduledDate: date,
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
    createdAt: 1,
    updatedAt: 1,
    ...overrides
  };
  insertTask(db, task);
}

function done(
  partial: Partial<Task>
): Partial<Task> {
  return { status: 'done', ...partial };
}

describe('getStatsOverview week window', () => {
  it('sums done actual minutes inside the 7-day window only', () => {
    const db = makeTestDb();
    insertTestProfile(db);
    addTask(db, 'outside', '2026-10-11', done({ actualMin: 60 }));
    addTask(db, 'day-1', '2026-10-12', done({ actualMin: 30 }));
    addTask(db, 'day-4', '2026-10-15', done({ actualMin: 10 }));
    addTask(db, 'today', '2026-10-18', done({ actualMin: 45 }));
    addTask(db, 'todo', '2026-10-18', { actualMin: 90 });
    addTask(db, 'no-actual', '2026-10-18', { status: 'done' });

    const stats = getStatsOverview(
      db,
      'profile-test',
      new Date(2026, 9, 18, 12, 0, 0).getTime()
    );

    expect(stats.weekByDay).toEqual([30, 0, 0, 10, 0, 0, 45]);
    expect(stats.weekMinutes).toBe(85);
    db.close();
  });

  it('does not mix in another profile', () => {
    const db = makeTestDb();
    insertTestProfile(db);
    insertTestProfile(db, 'profile-other');
    addTask(db, 'own', '2026-10-18', done({ actualMin: 25 }));
    addTask(db, 'foreign', '2026-10-18', {
      ...done({ actualMin: 500 }),
      profileId: 'profile-other'
    });

    const stats = getStatsOverview(
      db,
      'profile-test',
      new Date(2026, 9, 18, 12, 0, 0).getTime()
    );
    expect(stats.weekMinutes).toBe(25);
    db.close();
  });

  it('uses the 04:00 study-day boundary for "today"', () => {
    const db = makeTestDb();
    insertTestProfile(db);
    addTask(db, 'yesterday', '2026-10-18', done({ actualMin: 25 }));
    addTask(db, 'after-midnight', '2026-10-19', done({ actualMin: 40 }));

    const beforeBoundary = getStatsOverview(
      db,
      'profile-test',
      new Date(2026, 9, 19, 3, 30, 0).getTime()
    );
    expect(beforeBoundary.weekByDay).toHaveLength(7);
    expect(beforeBoundary.weekByDay[6]).toBe(25);
    expect(beforeBoundary.weekMinutes).toBe(25);

    const atBoundary = getStatsOverview(
      db,
      'profile-test',
      new Date(2026, 9, 19, 4, 0, 0).getTime()
    );
    expect(atBoundary.weekByDay[5]).toBe(25);
    expect(atBoundary.weekByDay[6]).toBe(40);
    expect(atBoundary.weekMinutes).toBe(65);
    db.close();
  });
});

describe('getStatsOverview streak', () => {
  it('counts consecutive done days ending today', () => {
    const db = makeTestDb();
    insertTestProfile(db);
    addTask(db, 'd-16', '2026-10-16', done({ actualMin: 5 }));
    addTask(db, 'd-17', '2026-10-17', done({ actualMin: 5 }));
    addTask(db, 'd-18', '2026-10-18', done({ actualMin: 5 }));

    const stats = getStatsOverview(
      db,
      'profile-test',
      new Date(2026, 9, 18, 12, 0, 0).getTime()
    );
    expect(stats.streakDays).toBe(3);
    db.close();
  });

  it('returns 0 when today has no completed task', () => {
    const db = makeTestDb();
    insertTestProfile(db);
    addTask(db, 'd-16', '2026-10-16', done({ actualMin: 5 }));
    addTask(db, 'd-17', '2026-10-17', done({ actualMin: 5 }));

    const stats = getStatsOverview(
      db,
      'profile-test',
      new Date(2026, 9, 18, 12, 0, 0).getTime()
    );
    expect(stats.streakDays).toBe(0);
    db.close();
  });

  it('stops at the first missing day', () => {
    const db = makeTestDb();
    insertTestProfile(db);
    addTask(db, 'd-15', '2026-10-15', done({ actualMin: 5 }));
    addTask(db, 'd-16', '2026-10-16', done({ actualMin: 5 }));
    addTask(db, 'd-18', '2026-10-18', done({ actualMin: 5 }));

    const stats = getStatsOverview(
      db,
      'profile-test',
      new Date(2026, 9, 18, 12, 0, 0).getTime()
    );
    expect(stats.streakDays).toBe(1);
    db.close();
  });

  it('does not continue through a done task without actual minutes', () => {
    const db = makeTestDb();
    insertTestProfile(db);
    addTask(db, 'd-16', '2026-10-16', done({ actualMin: 5 }));
    addTask(db, 'no-actual', '2026-10-17', done({ actualMin: null }));
    addTask(db, 'today', '2026-10-18', done({ actualMin: 5 }));

    const stats = getStatsOverview(
      db,
      'profile-test',
      new Date(2026, 9, 18, 12, 0, 0).getTime()
    );
    expect(stats.streakDays).toBe(1);
    // 与柱状同口径：done + 空 actual_min 不计入 10-17。
    expect(stats.weekByDay[5]).toBe(0);
    db.close();
  });

  it('ignores todo and deleted tasks when walking the streak', () => {
    const db = makeTestDb();
    insertTestProfile(db);
    addTask(db, 'd-16', '2026-10-16', done({ actualMin: 5 }));
    addTask(db, 'todo', '2026-10-17', { actualMin: 5 });
    addTask(db, 'deleted', '2026-10-17', done({ actualMin: 5 }));
    db.prepare('UPDATE task SET deleted_at = ? WHERE id = ?').run(123, 'deleted');
    addTask(db, 'today', '2026-10-18', done({ actualMin: 5 }));

    const stats = getStatsOverview(
      db,
      'profile-test',
      new Date(2026, 9, 18, 12, 0, 0).getTime()
    );
    expect(stats.streakDays).toBe(1);
    db.close();
  });
});

describe('getStatsOverview subject mastery', () => {
  it('averages every node and treats missing states as zero', () => {
    const db = makeTestDb();
    insertTestProfile(db);
    const mathOne = insertTestNode(db, 'profile-test', 'math');
    const english = insertTestNode(db, 'profile-test', 'english');
    const politics = insertTestNode(db, 'profile-test', 'politics');
    const n825 = insertTestNode(db, 'profile-test', '825');
    const insertedAt = Date.now();

    db.prepare(
      `UPDATE subject SET order_index = CASE code
         WHEN 'math' THEN 0 WHEN 'english' THEN 1
         WHEN 'politics' THEN 2 WHEN '825' THEN 3 END`
    ).run();

    db.prepare(
      `INSERT INTO knowledge_node
        (id, module_id, parent_id, title, kind, exam_weight, difficulty,
         target_mastery, order_index, syllabus_version, description,
         created_at, updated_at, deleted_at, device_id)
       VALUES ('node-math-2', 'module-math', NULL, '节点 math 2', 'chapter',
               1, 3, 4, 1, '2026', NULL, ?, ?, NULL, 'test-device')`
    ).run(insertedAt, insertedAt);

    // politics 有两个节点，但只给其中一个写入状态；均值应为有值节点的一半。
    db.prepare(
      `INSERT INTO knowledge_node
        (id, module_id, parent_id, title, kind, exam_weight, difficulty,
         target_mastery, order_index, syllabus_version, description,
         created_at, updated_at, deleted_at, device_id)
       VALUES ('node-politics-2', 'module-politics', NULL, '节点 politics 2',
               'chapter', 1, 3, 4, 1, '2026', NULL, ?, ?, NULL, 'test-device')`
    ).run(insertedAt, insertedAt);

    const state = db.prepare(
      `INSERT INTO user_node_state
        (profile_id, node_id, self_rating, mastery, confidence,
         last_studied_at, next_review_at, review_count, updated_by, updated_at)
       VALUES (?, ?, 0, ?, 0.5, NULL, NULL, 1, 'self', ?)`
    );
    state.run('profile-test', mathOne, 4.1, insertedAt);
    state.run('profile-test', 'node-math-2', 2.2, insertedAt);
    state.run('profile-test', english, 1.5, insertedAt);
    state.run('profile-test', politics, 4, insertedAt);
    state.run('profile-test', n825, 5, insertedAt);

    // 825 的节点与状态全部删除，用来验证“科目无节点 → 0”。
    db.prepare('DELETE FROM user_node_state WHERE node_id = ?').run(n825);
    db.prepare('DELETE FROM knowledge_node WHERE id = ?').run(n825);

    const stats = getStatsOverview(
      db,
      'profile-test',
      new Date(2026, 9, 18, 12, 0, 0).getTime()
    );

    expect(stats.subjects.map((subject) => subject.code)).toEqual([
      'math',
      'english',
      'politics',
      '825'
    ]);
    expect(stats.subjects.map((subject) => subject.name)).toEqual([
      '科目 math',
      '科目 english',
      '科目 politics',
      '科目 825'
    ]);
    expect(stats.subjects[0].mastery).toBeCloseTo(3.15, 10);
    expect(stats.subjects[1].mastery).toBeCloseTo(1.5, 10);
    // politics 两个节点中只有一个有 mastery=4，另一个缺失状态按 0。
    expect(stats.subjects[2].mastery).toBeCloseTo(2, 10);
    expect(stats.subjects[3].mastery).toBe(0);
    db.close();
  });
});
