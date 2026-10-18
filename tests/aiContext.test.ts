import type Database from 'better-sqlite3';
import { describe, expect, it } from 'vitest';
import {
  buildContext,
  normalizeLocator
} from '../src/main/ai/aiContext';
import { getStudyDate, isCalendarDate } from '../src/shared/date';
import type { Material, Task } from '../src/shared/types';
import { upsertDailyLog } from '../src/main/repositories/dailyLogRepo';
import { insertMaterial } from '../src/main/repositories/materialRepo';
import { insertTask } from '../src/main/repositories/taskRepo';
import {
  insertTestNode,
  insertTestProfile,
  makeTestDb
} from './helpers/db';

const NOW = Date.now();

function insertFixtureMaterial(
  db: Database.Database,
  material: Pick<Material, 'id' | 'profileId' | 'subjectId' | 'title'> & {
    note?: string | null;
  }
): void {
  insertMaterial(db, {
    id: material.id,
    profileId: material.profileId,
    subjectId: material.subjectId,
    title: material.title,
    kind: 'book',
    edition: null,
    note: material.note ?? null,
    active: true
  });
}

function insertFixtureTask(
  db: Database.Database,
  task: Pick<
    Task,
    'id' | 'profileId' | 'title' | 'scheduledDate' | 'materialId'
  > & { notes?: string | null; status?: Task['status']; actualMin?: number | null }
): void {
  insertTask(db, {
    id: task.id,
    profileId: task.profileId,
    title: task.title,
    type: 'study',
    plannedMin: 45,
    actualMin: task.actualMin ?? null,
    scheduledDate: task.scheduledDate,
    status: task.status ?? 'todo',
    priorityScore: 0,
    isMainline: true,
    source: 'manual',
    locked: false,
    notes: task.notes ?? null,
    materialId: task.materialId,
    materialRef: '第 1 章',
    specificity: 'coarse',
    doneCriteria: null,
    createdAt: NOW,
    updatedAt: NOW
  });
}

describe('AI context whitelist', () => {
  it('never includes journal text or task notes', () => {
    const db = makeTestDb();
    insertTestProfile(db, 'profile-a');
    const nodeId = insertTestNode(db, 'profile-a', 'math');
    insertFixtureMaterial(db, {
      id: 'mat-a',
      profileId: 'profile-a',
      subjectId: 'subject-math',
      title: '《数学 1000 题》',
      note: 'SECRET_MATERIAL_NOTE'
    });
    insertFixtureTask(db, {
      id: 'task-a',
      profileId: 'profile-a',
      title: '极限练习',
      scheduledDate: getStudyDate(new Date()),
      materialId: 'mat-a',
      notes: 'SECRET_NOTE_SENTINEL',
      status: 'done',
      actualMin: 40
    });
    upsertDailyLog(
      db,
      'profile-a',
      {
        date: getStudyDate(new Date()),
        sleepHours: 7,
        energy: 3,
        mood: 3,
        focusSelf: 3,
        note: 'SECRET_DIARY_SENTINEL'
      },
      NOW
    );

    const context = buildContext(db, 'profile-a', {
      taskId: 'task-a',
      nodeId
    });
    const payload = JSON.stringify(context);

    expect(payload).not.toContain('SECRET_DIARY_SENTINEL');
    expect(payload).not.toContain('SECRET_NOTE_SENTINEL');
    expect(payload).not.toContain('SECRET_MATERIAL_NOTE');
    expect(payload).not.toContain('daily_log');
    expect(payload).not.toContain('notes');

    // 上下文确实带上了当前任务与节点，而不是空对象。
    expect(context.task?.title).toBe('极限练习');
    expect(context.node?.id).toBe(nodeId);
    expect(context.materials.map((material) => material.id)).toEqual(['mat-a']);

    // 只保留白名单字段。
    expect(Object.keys(context.materials[0]).sort()).toEqual([
      'edition',
      'id',
      'kind',
      'subjectCode',
      'title'
    ]);
    expect(Object.keys(context.task!).sort()).toEqual([
      'actualMin',
      'id',
      'materialId',
      'materialRef',
      'plannedMin',
      'scheduledDate',
      'specificity',
      'status',
      'steps',
      'title',
      'type'
    ]);
    expect(context.recentCompletion).toEqual({
      days: 1,
      plannedMin: 45,
      actualMin: 40
    });
    expect(context.recentTaskTitles).toEqual(['极限练习']);

    db.close();
  });

  it('accepts only real calendar dates in locators and shared helpers', () => {
    expect(isCalendarDate('2026-02-28')).toBe(true);
    expect(isCalendarDate('2026-02-30')).toBe(false);
    expect(isCalendarDate('2026-13-40')).toBe(false);
    expect(isCalendarDate('2026-1-5')).toBe(false);
    expect(isCalendarDate('')).toBe(false);
    expect(isCalendarDate(20260228)).toBe(false);

    expect(normalizeLocator({ date: '2026-02-28' })).toEqual({
      date: '2026-02-28'
    });
    expect(normalizeLocator({ date: '2026-13-40' })).toEqual({});
    expect(normalizeLocator({ date: '2026-02-30' })).toEqual({});
    expect(normalizeLocator({ taskId: 42 as unknown as string })).toEqual({});
  });

  it("never mixes another profile's materials, nodes, or tasks", () => {
    const db = makeTestDb();
    insertTestProfile(db, 'profile-a');
    insertTestProfile(db, 'profile-b');

    const nodeA = insertTestNode(db, 'profile-a', 'math');
    const nodeB = insertTestNode(db, 'profile-b', '825');

    insertFixtureMaterial(db, {
      id: 'mat-a',
      profileId: 'profile-a',
      subjectId: 'subject-math',
      title: 'A 的资料'
    });
    insertFixtureMaterial(db, {
      id: 'mat-b',
      profileId: 'profile-b',
      subjectId: 'subject-825',
      title: 'B_PROFILE_MATERIAL_SENTINEL'
    });

    insertFixtureTask(db, {
      id: 'task-a',
      profileId: 'profile-a',
      title: 'A 的任务',
      scheduledDate: getStudyDate(new Date()),
      materialId: 'mat-a'
    });
    insertFixtureTask(db, {
      id: 'task-b',
      profileId: 'profile-b',
      title: 'B_PROFILE_TASK_SENTINEL',
      scheduledDate: getStudyDate(new Date()),
      materialId: 'mat-b'
    });

    // 正常的 A 上下文只包含 A 自己的数据。
    const ownContext = buildContext(db, 'profile-a', {
      taskId: 'task-a',
      nodeId: nodeA
    });
    const ownPayload = JSON.stringify(ownContext);
    expect(ownPayload).toContain('mat-a');
    expect(ownPayload).toContain(nodeA);
    expect(ownPayload).not.toContain('mat-b');
    expect(ownPayload).not.toContain(nodeB);
    expect(ownPayload).not.toContain('B_PROFILE_MATERIAL_SENTINEL');
    expect(ownPayload).not.toContain('B_PROFILE_TASK_SENTINEL');

    // 即使渲染层递来别的 profile 的定位符，主进程也不会读取它。
    const crossContext = buildContext(db, 'profile-a', {
      taskId: 'task-b',
      nodeId: nodeB
    });
    const crossPayload = JSON.stringify(crossContext);
    expect(crossContext.task).toBeUndefined();
    expect(crossContext.node).toBeUndefined();
    expect(crossContext.materials.map((material) => material.id)).toEqual([
      'mat-a'
    ]);
    expect(crossPayload).not.toContain('mat-b');
    expect(crossPayload).not.toContain(nodeB);
    expect(crossPayload).not.toContain('B_PROFILE');

    db.close();
  });

  it('ignores non-string and malformed locator values', () => {
    const db = makeTestDb();
    insertTestProfile(db, 'profile-a');
    const nodeId = insertTestNode(db, 'profile-a', 'math');

    const context = buildContext(db, 'profile-a', {
      nodeId: 42 as unknown as string,
      taskId: { id: 'task-a' } as unknown as string,
      date: 'not-a-date'
    });

    expect(context.node).toBeUndefined();
    expect(context.task).toBeUndefined();
    expect(context.materials).toEqual([]);
    expect(context.profile.examDate).toBe('2026-12-19');
    // 非法日期被忽略，使用今天，因此节点未被查询到；这里再确认合法定位符仍有效。
    const withNode = buildContext(db, 'profile-a', { nodeId });
    expect(withNode.node?.id).toBe(nodeId);

    db.close();
  });
});
