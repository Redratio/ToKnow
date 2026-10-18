import { describe, expect, it } from 'vitest';
import type { Material, Task } from '../src/shared/types';
import {
  insertMaterial,
  listMaterials,
  updateMaterial
} from '../src/main/repositories/materialRepo';
import {
  insertSteps,
  listSteps,
  toggleStep
} from '../src/main/repositories/taskStepRepo';
import { insertTask } from '../src/main/repositories/taskRepo';
import { insertTestNode, insertTestProfile, makeTestDb } from './helpers/db';

const now = Date.parse('2026-10-18T12:00:00+08:00');

function makeMaterial(overrides: Partial<Material> = {}): Material {
  return {
    id: 'material-1',
    profileId: 'profile-test',
    subjectId: 'subject-a',
    title: '电路理论·基础篇',
    kind: 'book',
    edition: null,
    note: null,
    active: true,
    ...overrides
  };
}

function makeTask(overrides: Partial<Task> = {}): Task {
  return {
    id: 'task-1',
    profileId: 'profile-test',
    title: '学习电路',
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
    createdAt: now,
    updatedAt: now,
    ...overrides
  };
}

function seededDb() {
  const db = makeTestDb();
  insertTestProfile(db);
  insertTestProfile(db, 'profile-other');
  insertTestNode(db, 'profile-test', 'a');
  insertTestNode(db, 'profile-test', 'b');
  insertTestNode(db, 'profile-other', 'c');
  return db;
}

describe('materialRepo', () => {
  it('inserts a material and returns the mapped row', () => {
    const db = seededDb();
    const inserted = insertMaterial(db, makeMaterial());
    expect(inserted).toMatchObject({
      id: 'material-1',
      profileId: 'profile-test',
      subjectId: 'subject-a',
      title: '电路理论·基础篇',
      kind: 'book',
      edition: null,
      note: null,
      active: true
    });
    db.close();
  });

  it('rejects a subject owned by another profile', () => {
    const db = seededDb();
    expect(() =>
      insertMaterial(db, makeMaterial({ subjectId: 'subject-c' }))
    ).toThrow('SUBJECT_NOT_FOUND');
    db.close();
  });

  it('lists only active, non-deleted materials of the requested profile', () => {
    const db = seededDb();
    insertMaterial(db, makeMaterial({ id: 'm-book' }));
    insertMaterial(
      db,
      makeMaterial({ id: 'm-bank', subjectId: 'subject-b', kind: 'question_bank' })
    );
    insertMaterial(db, makeMaterial({ id: 'm-inactive', active: false }));
    insertMaterial(
      db,
      makeMaterial({
        id: 'm-other',
        profileId: 'profile-other',
        subjectId: 'subject-c'
      })
    );
    insertMaterial(db, makeMaterial({ id: 'm-deleted' }));
    db.prepare('UPDATE material SET deleted_at = ? WHERE id = ?').run(now, 'm-deleted');

    const ids = listMaterials(db, 'profile-test').map((m) => m.id);
    expect(ids.sort()).toEqual(['m-bank', 'm-book']);

    const inactive = listMaterials(db, 'profile-test', { includeInactive: true }).map(
      (m) => m.id
    );
    expect(inactive.sort()).toEqual(['m-bank', 'm-book', 'm-inactive']);

    const bySubject = listMaterials(db, 'profile-test', {
      subjectId: 'subject-b'
    }).map((m) => m.id);
    expect(bySubject).toEqual(['m-bank']);
    db.close();
  });

  it('updates a material scoped to its profile', () => {
    const db = seededDb();
    insertMaterial(db, makeMaterial());

    const updated = updateMaterial(
      db,
      'profile-test',
      'material-1',
      {
        title: '电路理论·高级篇',
        kind: 'past_paper',
        edition: '2024',
        note: '重点',
        active: false
      },
      now + 1_000
    );
    expect(updated).toMatchObject({
      id: 'material-1',
      title: '电路理论·高级篇',
      kind: 'past_paper',
      edition: '2024',
      note: '重点',
      active: false
    });

    expect(() =>
      updateMaterial(db, 'profile-other', 'material-1', { title: 'x' }, now)
    ).toThrow('MATERIAL_NOT_FOUND');

    db.prepare('UPDATE material SET deleted_at = ? WHERE id = ?').run(now, 'material-1');
    expect(() =>
      updateMaterial(db, 'profile-test', 'material-1', { title: 'x' }, now)
    ).toThrow('MATERIAL_NOT_FOUND');
    db.close();
  });
});

describe('task material linkage', () => {
  it('rejects a material owned by another profile', () => {
    const db = seededDb();
    insertMaterial(db, makeMaterial({ id: 'own-material' }));
    insertMaterial(
      db,
      makeMaterial({
        id: 'other-material',
        profileId: 'profile-other',
        subjectId: 'subject-c'
      })
    );

    expect(() =>
      insertTask(db, makeTask({ materialId: 'other-material' }))
    ).toThrow('MATERIAL_NOT_FOUND');
    expect(() =>
      insertTask(db, makeTask({ id: 'task-2', materialId: 'own-material' }))
    ).not.toThrow();
    db.close();
  });
});

describe('taskStepRepo', () => {
  it('inserts and lists steps in order', () => {
    const db = seededDb();
    insertTask(db, makeTask());

    const inserted = insertSteps(
      db,
      'task-1',
      [
        { text: '看第一节', plannedMin: 20 },
        { text: '做例题', plannedMin: 10 }
      ],
      'profile-test'
    );
    expect(inserted).toHaveLength(2);
    expect(inserted.map((step) => step.orderIndex)).toEqual([0, 1]);
    expect(inserted.map((step) => step.text)).toEqual(['看第一节', '做例题']);
    expect(inserted.every((step) => step.taskId === 'task-1')).toBe(true);
    expect(inserted.every((step) => step.done === false)).toBe(true);

    const listed = listSteps(db, 'task-1', 'profile-test');
    expect(listed.map((step) => step.id)).toEqual(inserted.map((step) => step.id));
    db.close();
  });

  it('appends steps after existing ones and returns only the new rows', () => {
    const db = seededDb();
    insertTask(db, makeTask());

    const first = insertSteps(db, 'task-1', [{ text: 'A' }], 'profile-test');
    const second = insertSteps(db, 'task-1', [{ text: 'B' }], 'profile-test');

    expect(first).toHaveLength(1);
    expect(second).toHaveLength(1);
    expect(second[0].text).toBe('B');
    expect(second[0].orderIndex).toBe(1);

    const all = listSteps(db, 'task-1', 'profile-test');
    expect(all.map((step) => step.text)).toEqual(['A', 'B']);
    expect(all.map((step) => step.orderIndex)).toEqual([0, 1]);
    expect(new Set(all.map((step) => step.id)).size).toBe(2);
    db.close();
  });

  it('enforces task ownership for reads and writes', () => {
    const db = seededDb();
    insertTask(db, makeTask());
    insertSteps(db, 'task-1', [{ text: '看第一节' }], 'profile-test');

    expect(() =>
      insertSteps(db, 'task-1', [{ text: '越权' }], 'profile-other')
    ).toThrow('TASK_NOT_FOUND');
    expect(listSteps(db, 'task-1', 'profile-other')).toEqual([]);

    db.prepare('UPDATE task SET deleted_at = ? WHERE id = ?').run(now, 'task-1');
    expect(listSteps(db, 'task-1', 'profile-test')).toEqual([]);
    expect(() =>
      insertSteps(db, 'task-1', [{ text: '已删除任务' }], 'profile-test')
    ).toThrow('TASK_NOT_FOUND');
    db.close();
  });

  it('toggles a step scoped to its task profile', () => {
    const db = seededDb();
    insertTask(db, makeTask());
    const [step] = insertSteps(
      db,
      'task-1',
      [{ text: '看第一节', plannedMin: 20 }],
      'profile-test'
    );

    const done = toggleStep(db, 'profile-test', step.id, true, now + 5_000);
    expect(done.done).toBe(true);
    expect(done.doneAt).toBe(now + 5_000);

    const undone = toggleStep(db, 'profile-test', step.id, false, now + 6_000);
    expect(undone.done).toBe(false);
    expect(undone.doneAt).toBeNull();

    expect(() =>
      toggleStep(db, 'profile-other', step.id, true, now)
    ).toThrow('STEP_NOT_FOUND');

    db.prepare('UPDATE task SET deleted_at = ? WHERE id = ?').run(now, 'task-1');
    expect(() =>
      toggleStep(db, 'profile-test', step.id, true, now)
    ).toThrow('STEP_NOT_FOUND');
    db.close();
  });
});
