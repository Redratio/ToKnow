import type Database from 'better-sqlite3';
import { describe, expect, it } from 'vitest';
import {
  getTaskById,
  insertTask
} from '../src/main/repositories/taskRepo';
import {
  deleteStepsForTask,
  insertSteps,
  listSteps,
  toggleStep
} from '../src/main/repositories/taskStepRepo';
import type { Task } from '../src/shared/types';
import {
  insertTestProfile,
  makeTestDb
} from './helpers/db';

const NOW = Date.parse('2026-10-18T12:00:00+08:00');

function makeTask(id: string, profileId = 'profile-test'): Task {
  return {
    id,
    profileId,
    title: '步骤任务',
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
    createdAt: NOW,
    updatedAt: NOW
  };
}

function fixture(): Database.Database {
  const db = makeTestDb();
  insertTestProfile(db);
  insertTestProfile(db, 'profile-other');
  insertTask(db, makeTask('task-a'));
  insertTask(db, makeTask('task-b', 'profile-other'));
  return db;
}

describe('task steps repository', () => {
  it('toggles a step and records done_at', () => {
    const db = fixture();
    const [step] = insertSteps(
      db,
      'task-a',
      [{ text: '第一步', plannedMin: 10 }],
      'profile-test'
    );

    const done = toggleStep(db, 'profile-test', step.id, true, NOW + 1_000);
    expect(done.done).toBe(true);
    expect(done.doneAt).toBe(NOW + 1_000);

    const undone = toggleStep(db, 'profile-test', step.id, false, NOW + 2_000);
    expect(undone.done).toBe(false);
    expect(undone.doneAt).toBeNull();
    db.close();
  });

  it('rejects toggling another profile’s step', () => {
    const db = fixture();
    const [step] = insertSteps(
      db,
      'task-b',
      [{ text: '别人的步骤', plannedMin: 5 }],
      'profile-other'
    );

    expect(() => toggleStep(db, 'profile-test', step.id, true, NOW)).toThrow(
      'STEP_NOT_FOUND'
    );
    expect(
      db.prepare('SELECT done FROM task_step WHERE id = ?').get(step.id)
    ).toEqual({ done: 0 });
    db.close();
  });

  it('deletes only the target task’s steps after a profile check', () => {
    const db = fixture();
    insertSteps(db, 'task-a', [{ text: 'A1', plannedMin: 5 }], 'profile-test');
    insertSteps(
      db,
      'task-b',
      [{ text: 'B1', plannedMin: 5 }],
      'profile-other'
    );

    expect(() => deleteStepsForTask(db, 'task-b', 'profile-test')).toThrow(
      'TASK_NOT_FOUND'
    );

    deleteStepsForTask(db, 'task-a', 'profile-test');
    expect(listSteps(db, 'task-a', 'profile-test')).toHaveLength(0);
    expect(listSteps(db, 'task-b', 'profile-other')).toHaveLength(1);
    expect(getTaskById(db, 'task-a', 'profile-test')).not.toBeNull();
    db.close();
  });
});
