import { describe, expect, it } from 'vitest';
import { hasCheckin } from '../src/shared/dailyLog';
import { upsertDailyLog } from '../src/main/repositories/dailyLogRepo';
import { linkTaskNode } from '../src/main/repositories/taskRepo';
import {
  createManualTask,
  getDayView,
  getMonthView,
  rescheduleTask
} from '../src/main/services/calendarService';
import { generateDailyPlan } from '../src/main/services/planService';
import { appendDailyLogNote } from '../src/main/services/todayService';
import { seedTargetTree } from '../src/main/seed/targetTree';
import {
  insertTestNode,
  insertTestProfile,
  makeTestDb
} from './helpers/db';

const now = Date.parse('2026-10-18T12:00:00+08:00');

function seededDb() {
  const db = makeTestDb();
  insertTestProfile(db);
  seedTargetTree(db, 'profile-test');
  return db;
}

describe('getMonthView', () => {
  it('returns every day of the month with task counts and check-in dots', () => {
    const db = seededDb();
    generateDailyPlan(db, 'profile-test', '2026-10-18', now);
    upsertDailyLog(
      db,
      'profile-test',
      { date: '2026-10-18', sleepHours: 7, energy: 3, mood: 3, focusSelf: 3 },
      now
    );

    const month = getMonthView(db, 'profile-test', 2026, 10);
    expect(month.days).toHaveLength(31);
    expect(month.days[0].date).toBe('2026-10-01');
    expect(month.tasks).toHaveLength(3);

    const day = month.days.find((d) => d.date === '2026-10-18')!;
    expect(day.taskCount).toBe(3);
    expect(day.doneCount).toBe(0);
    expect(day.plannedMin).toBe(480);
    expect(day.hasCheckIn).toBe(true);

    expect(month.days.find((d) => d.date === '2026-10-19')?.taskCount).toBe(0);
    db.close();
  });

  it('does not treat a note-only log as a check-in', () => {
    const db = seededDb();
    // 复盘 fallback 只追加 note，四项打卡指标全为 null。
    appendDailyLogNote(db, 'profile-test', '复盘原文', now);

    const month = getMonthView(db, 'profile-test', 2026, 10);
    const day = month.days.find((d) => d.date === '2026-10-18')!;
    expect(day.hasCheckIn).toBe(false);
    expect(getDayView(db, 'profile-test', '2026-10-18').dailyLog?.note).toBe(
      '复盘原文'
    );
    db.close();
  });

  it('keeps a real check-in when a note is appended later', () => {
    const db = seededDb();
    upsertDailyLog(
      db,
      'profile-test',
      {
        date: '2026-10-18',
        sleepHours: 7,
        energy: 4,
        mood: 3,
        focusSelf: 5,
        note: null
      },
      now
    );
    appendDailyLogNote(db, 'profile-test', '复盘原文', now + 1_000);

    const month = getMonthView(db, 'profile-test', 2026, 10);
    expect(
      month.days.find((d) => d.date === '2026-10-18')?.hasCheckIn
    ).toBe(true);
    const log = getDayView(db, 'profile-test', '2026-10-18').dailyLog;
    expect(log).toMatchObject({
      sleepHours: 7,
      energy: 4,
      mood: 3,
      focusSelf: 5,
      note: '复盘原文'
    });
    db.close();
  });
});

describe('hasCheckin', () => {
  const base = {
    id: 'log-1',
    profileId: 'profile-test',
    date: '2026-10-18',
    sleepHours: null,
    energy: null,
    mood: null,
    focusSelf: null,
    note: '只有笔记',
    checkinAt: now
  };

  it('is false for null and note-only logs', () => {
    expect(hasCheckin(null)).toBe(false);
    expect(hasCheckin(undefined)).toBe(false);
    expect(hasCheckin(base)).toBe(false);
  });

  it('is true when any check-in metric is present', () => {
    expect(hasCheckin({ ...base, sleepHours: 6 })).toBe(true);
    expect(hasCheckin({ ...base, energy: 3 })).toBe(true);
    expect(hasCheckin({ ...base, mood: 3 })).toBe(true);
    expect(hasCheckin({ ...base, focusSelf: 3 })).toBe(true);
  });
});

describe('manual tasks', () => {
  it('creates a task on a day and moves it to another day', () => {
    const db = seededDb();

    const task = createManualTask(
      db,
      'profile-test',
      { title: '电路第三章错题 1–10', date: '2026-10-20', plannedMin: 45 },
      now
    );
    expect(task.source).toBe('manual');
    expect(task.isMainline).toBe(false);
    expect(task.status).toBe('todo');
    expect(getDayView(db, 'profile-test', '2026-10-20').tasks.map((t) => t.id)).toContain(
      task.id
    );

    const moved = rescheduleTask(
      db,
      'profile-test',
      { taskId: task.id, date: '2026-10-22' },
      now
    );
    expect(moved.scheduledDate).toBe('2026-10-22');

    const month = getMonthView(db, 'profile-test', 2026, 10);
    expect(month.days.find((d) => d.date === '2026-10-20')?.taskCount).toBe(0);
    expect(month.days.find((d) => d.date === '2026-10-22')?.taskCount).toBe(1);
    db.close();
  });

  it('locks the mainline but still moves supporting and non-mainline manual tasks', () => {
    const db = seededDb();
    const plan = generateDailyPlan(db, 'profile-test', '2026-10-18', now);
    const mainline = plan.mainline!;
    const supporting = plan.supporting[0];

    expect(() =>
      rescheduleTask(
        db,
        'profile-test',
        { taskId: mainline.id, date: '2026-10-19' },
        now + 1_000
      )
    ).toThrow('MAINLINE_LOCKED');

    const storedMainline = db
      .prepare('SELECT scheduled_date, is_mainline FROM task WHERE id = ?')
      .get(mainline.id) as { scheduled_date: string; is_mainline: number };
    expect(storedMainline.scheduled_date).toBe('2026-10-18');
    expect(storedMainline.is_mainline).toBe(1);

    const movedSupporting = rescheduleTask(
      db,
      'profile-test',
      { taskId: supporting.id, date: '2026-10-19' },
      now + 2_000
    );
    expect(movedSupporting.scheduledDate).toBe('2026-10-19');

    const manual = createManualTask(
      db,
      'profile-test',
      { title: '普通手动任务', date: '2026-10-20', plannedMin: 30 },
      now + 3_000
    );
    const movedManual = rescheduleTask(
      db,
      'profile-test',
      { taskId: manual.id, date: '2026-10-21' },
      now + 4_000
    );
    expect(movedManual.scheduledDate).toBe('2026-10-21');
    db.close();
  });

  it('rejects linking a node owned by another profile', () => {
    const db = seededDb();
    insertTestProfile(db, 'profile-other');
    const foreignNode = insertTestNode(db, 'profile-other', 'foreign-node');
    const ownTask = createManualTask(
      db,
      'profile-test',
      { title: '本档案任务', date: '2026-10-20', plannedMin: 30 },
      now
    );

    expect(() =>
      createManualTask(
        db,
        'profile-test',
        {
          title: '跨档案节点',
          date: '2026-10-20',
          plannedMin: 30,
          nodeId: foreignNode
        },
        now + 1_000
      )
    ).toThrow('NODE_NOT_FOUND');
    expect(() => linkTaskNode(db, ownTask.id, foreignNode)).toThrow(
      'NODE_NOT_FOUND'
    );

    const linked = db
      .prepare('SELECT COUNT(*) AS c FROM task_node WHERE node_id = ?')
      .get(foreignNode) as { c: number };
    expect(linked.c).toBe(0);
    db.close();
  });

  it('rejects invalid titles, minutes, dates and missing tasks', () => {
    const db = seededDb();
    expect(() =>
      createManualTask(
        db,
        'profile-test',
        { title: '   ', date: '2026-10-20', plannedMin: 45 },
        now
      )
    ).toThrow('INVALID_TASK_TITLE');
    expect(() =>
      createManualTask(
        db,
        'profile-test',
        { title: '任务', date: '2026-10-20', plannedMin: 4 },
        now
      )
    ).toThrow('INVALID_TASK_MINUTES');
    expect(() =>
      createManualTask(
        db,
        'profile-test',
        { title: '任务', date: '2026-13-01', plannedMin: 30 },
        now
      )
    ).toThrow('INVALID_DATE');
    expect(() =>
      rescheduleTask(
        db,
        'profile-test',
        { taskId: 'missing', date: '2026-10-21' },
        now
      )
    ).toThrow('TASK_NOT_FOUND');
    db.close();
  });
});

describe('getMonthView subject markers', () => {
  function dayOf(db: ReturnType<typeof seededDb>, date: string) {
    return getMonthView(db, 'profile-test', 2026, 10).days.find(
      (day) => day.date === date
    )!;
  }

  it('includes the subject code of a task linked to a node', () => {
    const db = seededDb();
    createManualTask(
      db,
      'profile-test',
      {
        title: '数学任务',
        date: '2026-10-20',
        plannedMin: 45,
        nodeId: 'node_0_0_0'
      },
      now
    );

    expect(dayOf(db, '2026-10-20').subjectCodes).toEqual(['math']);
    db.close();
  });

  it('deduplicates two nodes in the same subject to one code', () => {
    const db = seededDb();
    const task = createManualTask(
      db,
      'profile-test',
      {
        title: '同一科目的两个节点',
        date: '2026-10-20',
        plannedMin: 45,
        nodeId: 'node_0_0_0'
      },
      now
    );
    linkTaskNode(db, task.id, 'node_0_0_1');

    expect(dayOf(db, '2026-10-20').subjectCodes).toEqual(['math']);
    db.close();
  });

  it('caps four subjects at three codes in subject order', () => {
    const db = seededDb();
    const nodeIds = ['node_0_0_0', 'node_1_0_0', 'node_2_0_0', 'node_3_0_0'];
    nodeIds.forEach((nodeId, index) => {
      createManualTask(
        db,
        'profile-test',
        {
          title: `学科任务 ${index}`,
          date: '2026-10-21',
          plannedMin: 20,
          nodeId
        },
        now + index
      );
    });

    expect(dayOf(db, '2026-10-21').subjectCodes).toEqual([
      'math',
      'english',
      'politics'
    ]);
    db.close();
  });

  it('returns [] for a task without a node', () => {
    const db = seededDb();
    createManualTask(
      db,
      'profile-test',
      { title: '未关联节点', date: '2026-10-22', plannedMin: 30 },
      now
    );

    expect(dayOf(db, '2026-10-22').subjectCodes).toEqual([]);
    db.close();
  });

  it('carries the profile subjects in order with code, name and color', () => {
    const db = seededDb();
    const month = getMonthView(db, 'profile-test', 2026, 10);

    expect(month.subjects).toEqual([
      { code: 'math', name: '数学一', color: '#3B6EA5' },
      { code: 'english', name: '英语一', color: '#8A6D3B' },
      { code: 'politics', name: '政治', color: '#9A4F4F' },
      { code: '825', name: '825 电气科学基础', color: '#3F7A6B' }
    ]);
    expect(month.days.every((day) => Array.isArray(day.subjectCodes))).toBe(
      true
    );
    db.close();
  });
});

describe('getDayView', () => {
  it('returns the day tasks and the check-in summary', () => {
    const db = seededDb();
    upsertDailyLog(
      db,
      'profile-test',
      { date: '2026-10-20', sleepHours: 6.5, energy: 2, mood: 3, focusSelf: 2 },
      now
    );
    const view = getDayView(db, 'profile-test', '2026-10-20');
    expect(view.tasks).toHaveLength(0);
    expect(view.dailyLog?.sleepHours).toBe(6.5);
    db.close();
  });
});
