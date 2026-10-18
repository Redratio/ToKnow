import type Database from 'better-sqlite3';
import { daysBetween, getStudyDate } from '../../shared/date';
import type { DailyLog, Task, TodayView } from '../../shared/types';
import { getProfileById } from '../repositories/profileRepo';
import { getDailyLog, upsertDailyLog } from '../repositories/dailyLogRepo';
import { listTasksForDate } from '../repositories/taskRepo';
import { listSteps } from '../repositories/taskStepRepo';
import { generateDailyPlan } from './planService';

function withSteps(
  db: Database.Database,
  profileId: string,
  task: Task
): Task {
  return { ...task, steps: listSteps(db, task.id, profileId) };
}

export function getTodayView(
  db: Database.Database,
  profileId: string,
  date: string,
  nowMs: number
): TodayView {
  // 必须按调用方传入的 profileId 读取，不能用活动档案：
  // 否则非活动档案的 daysLeft 会悄悄使用另一个档案的考试日期。
  const profile = getProfileById(db, profileId);
  if (!profile) throw new Error('NO_PROFILE');

  const plan = generateDailyPlan(db, profileId, date, nowMs);
  const tasks = listTasksForDate(db, profileId, date);

  return {
    date,
    daysLeft: daysBetween(date, profile.examDate),
    plan: {
      ...plan,
      mainline: plan.mainline
        ? withSteps(db, profileId, plan.mainline)
        : null,
      supporting: plan.supporting.map((task) =>
        withSteps(db, profileId, task)
      )
    },
    dailyLog: getDailyLog(db, profileId, date),
    completedCount: tasks.filter((t) => t.status === 'done').length,
    totalCount: tasks.length
  };
}

/**
 * 把一段复盘原文追加到当天 `daily_log.note` 的新一行（不覆盖旧内容），
 * 其余 check-in 字段保持不变。`calendarService` 也会为展示读取
 * `daily_log`，因此这里不是该表的唯一读取者。
 */
export function appendDailyLogNote(
  db: Database.Database,
  profileId: string,
  text: string,
  nowMs: number
): DailyLog {
  const line = typeof text === 'string' ? text.trim().slice(0, 600) : '';
  if (line.length === 0) throw new Error('INVALID_DAILY_NOTE');

  const date = getStudyDate(new Date(nowMs));
  const existing = getDailyLog(db, profileId, date);

  return upsertDailyLog(
    db,
    profileId,
    {
      date,
      sleepHours: existing?.sleepHours ?? null,
      energy: existing?.energy ?? null,
      mood: existing?.mood ?? null,
      focusSelf: existing?.focusSelf ?? null,
      note: existing?.note ? `${existing.note}\n${line}` : line
    },
    nowMs
  );
}
