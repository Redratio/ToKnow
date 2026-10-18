import type Database from 'better-sqlite3';
import { getStudyDate } from '../../shared/date';
import type { StatsOverview, SubjectCode } from '../../shared/types';

const DAY_MS = 86_400_000;

/** 把 `YYYY-MM-DD` 转成 UTC 日序号，只用于日历日加减，不受本地 DST 影响。 */
function dayNumber(date: string): number {
  const [year, month, day] = date.split('-').map(Number);
  return Math.floor(Date.UTC(year, month - 1, day) / DAY_MS);
}

function shiftDate(date: string, delta: number): string {
  return new Date((dayNumber(date) + delta) * DAY_MS)
    .toISOString()
    .slice(0, 10);
}

interface WeekRow {
  date: string;
  minutes: number;
}

interface SubjectMasteryRow {
  code: string;
  name: string;
  mastery: number | null;
}

/**
 * 今日页状态条需要的只读聚合。
 * 只读 `task` 与 `user_node_state`（经 knowledge_node → module → subject），
 * 不读取 `daily_log`，也不再 import dailyLogRepo。
 */
export function getStatsOverview(
  db: Database.Database,
  profileId: string,
  nowMs: number
): StatsOverview {
  const today = getStudyDate(new Date(nowMs));
  const start = shiftDate(today, -6);
  const startDay = dayNumber(start);

  const weekRows = db
    .prepare(
      `SELECT scheduled_date AS date, SUM(actual_min) AS minutes
       FROM task
       WHERE profile_id = ? AND scheduled_date BETWEEN ? AND ?
         AND status = 'done' AND actual_min IS NOT NULL
         AND deleted_at IS NULL
       GROUP BY scheduled_date`
    )
    .all(profileId, start, today) as WeekRow[];

  const weekByDay = Array.from({ length: 7 }, () => 0);
  for (const row of weekRows) {
    const index = dayNumber(row.date) - startDay;
    if (index >= 0 && index < 7) {
      weekByDay[index] = row.minutes;
    }
  }

  const doneDates = db
    .prepare(
      `SELECT DISTINCT scheduled_date AS date
       FROM task
       WHERE profile_id = ? AND status = 'done'
         AND actual_min IS NOT NULL
         AND deleted_at IS NULL`
    )
    .all(profileId) as { date: string }[];
  const doneSet = new Set(doneDates.map((row) => row.date));

  let streakDays = 0;
  if (doneSet.has(today)) {
    let cursor = today;
    while (doneSet.has(cursor)) {
      streakDays += 1;
      cursor = shiftDate(cursor, -1);
    }
  }

  const subjectRows = db
    .prepare(
      `SELECT s.code AS code, s.name AS name,
              CASE WHEN COUNT(n.id) = 0 THEN 0
                   ELSE AVG(COALESCE(uns.mastery, 0)) END AS mastery
       FROM subject s
       LEFT JOIN module m
         ON m.subject_id = s.id AND m.deleted_at IS NULL
       LEFT JOIN knowledge_node n
         ON n.module_id = m.id AND n.deleted_at IS NULL
       LEFT JOIN user_node_state uns
         ON uns.node_id = n.id AND uns.profile_id = s.profile_id
       WHERE s.profile_id = ? AND s.deleted_at IS NULL
       GROUP BY s.id, s.code, s.name, s.order_index
       ORDER BY s.order_index, s.id`
    )
    .all(profileId) as SubjectMasteryRow[];

  return {
    weekMinutes: weekByDay.reduce((sum, minutes) => sum + minutes, 0),
    weekByDay,
    streakDays,
    subjects: subjectRows.map((row) => ({
      code: row.code as SubjectCode,
      name: row.name,
      mastery: row.mastery ?? 0
    }))
  };
}
