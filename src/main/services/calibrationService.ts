import type Database from 'better-sqlite3';
import { getStudyDate } from '../../shared/date';
import type { CalibrationSuggestion, Profile } from '../../shared/types';
import { getProfileById } from '../repositories/profileRepo';
import { getSetting, setSetting } from '../repositories/settingRepo';

const DAY_MS = 86_400_000;
const DISMISSED_AT_KEY = 'calibration.dismissedAt';
const DISMISS_MS = 7 * DAY_MS;
const MIN_SAMPLE_DAYS = 4;
const DEAD_BAND = 0.05;
const MIN_CAPACITY = 60;
const MAX_CAPACITY = 900;
/** 单次建议最多调整当前容量的 10%，避免一天的异常把容量带偏。 */
const MAX_ADJUST_RATIO = 0.1;

function dayNumber(date: string): number {
  const [year, month, day] = date.split('-').map(Number);
  return Math.floor(Date.UTC(year, month - 1, day) / DAY_MS);
}

function shiftDate(date: string, delta: number): string {
  return new Date((dayNumber(date) + delta) * DAY_MS)
    .toISOString()
    .slice(0, 10);
}

interface WindowRow {
  date: string;
  plannedMin: number | null;
  actualMin: number | null;
}

function isRecentlyDismissed(
  db: Database.Database,
  nowMs: number
): boolean {
  const raw = getSetting<unknown>(db, DISMISSED_AT_KEY, null);
  if (typeof raw !== 'number' || !Number.isFinite(raw)) return false;
  // 未来时间戳属于异常数据，不能因此把提示无限期压住。
  if (raw > nowMs) return false;
  return nowMs - raw < DISMISS_MS;
}

/**
 * 窗口为「截至昨天的 7 个自然日」，不含今天：今天仍在进行，计入会产生
 * 系统性偏低的完成率。日期口径与今日页一致，使用 04:00 学习日边界。
 */
export function getCalibration(
  db: Database.Database,
  profileId: string,
  nowMs: number
): CalibrationSuggestion | null {
  const profile = getProfileById(db, profileId);
  if (!profile) return null;
  // 拒绝后 7 天内不再提示，避免每天被同一个建议打扰。
  if (isRecentlyDismissed(db, nowMs)) return null;

  const today = getStudyDate(new Date(nowMs));
  const start = shiftDate(today, -7);
  const end = shiftDate(today, -1);

  const rows = db
    .prepare(
      `SELECT scheduled_date AS date,
              SUM(planned_min) AS plannedMin,
              SUM(CASE WHEN status = 'done' AND actual_min IS NOT NULL
                       THEN actual_min ELSE 0 END) AS actualMin
       FROM task
       WHERE profile_id = ? AND scheduled_date BETWEEN ? AND ?
         AND deleted_at IS NULL
       GROUP BY scheduled_date`
    )
    .all(profileId, start, end) as WindowRow[];

  let plannedMin = 0;
  let actualMin = 0;
  // 分组结果里每一行都代表一个至少有一条未删除任务的自然日，即使计划为 0
  // 也算样本日；计划分钟为 0 只会影响比例的分母。
  const sampleDays = rows.length;
  for (const row of rows) {
    plannedMin += row.plannedMin ?? 0;
    actualMin += row.actualMin ?? 0;
  }

  if (sampleDays < MIN_SAMPLE_DAYS) return null;

  const ratio = actualMin / Math.max(1, plannedMin);
  // 5% 以内属于噪声，不调整；这也避免 78% 这类明显偏差被吞掉。
  if (Math.abs(ratio - 1) < DEAD_BAND) return null;

  const currentMin = profile.dailyCapacityMin;
  const delta = Math.round(currentMin * (ratio - 1));
  const maxDelta = currentMin * MAX_ADJUST_RATIO;
  const clamped = Math.max(-maxDelta, Math.min(maxDelta, delta));
  const suggestedMin = Math.max(
    MIN_CAPACITY,
    Math.min(MAX_CAPACITY, Math.round(currentMin + clamped))
  );
  // 四舍五入后没有变化时同样不提示。
  if (suggestedMin === currentMin) return null;

  return {
    currentMin,
    suggestedMin,
    sampleDays,
    actualRatio: Math.round(ratio * 100) / 100,
    reason: `近 7 天完成计划的 ${Math.round(ratio * 100)}%，建议把日容量从 ${currentMin} 调到 ${suggestedMin}。`
  };
}

/**
 * 采用时重新计算建议：界面可能已经停留很久，用户看到的建议可能已过期。
 * 拒绝与采用都会写入 dismissedAt，确保 7 天内不会连续弹出。
 */
export function applyCalibration(
  db: Database.Database,
  profileId: string,
  accept: boolean,
  nowMs: number
): Profile {
  const profile = getProfileById(db, profileId);
  if (!profile) throw new Error('PROFILE_NOT_FOUND');

  if (!accept) {
    setSetting(db, DISMISSED_AT_KEY, nowMs, nowMs);
    return profile;
  }

  const suggestion = getCalibration(db, profileId, nowMs);
  if (!suggestion) throw new Error('NO_CALIBRATION');

  db.transaction(() => {
    db.prepare(
      `UPDATE study_profile
       SET daily_capacity_min = ?, capacity_source = 'observed',
           capacity_confidence = 0.7, updated_at = ?
       WHERE id = ? AND deleted_at IS NULL`
    ).run(suggestion.suggestedMin, nowMs, profileId);
    setSetting(db, DISMISSED_AT_KEY, nowMs, nowMs);
  })();

  const updated = getProfileById(db, profileId);
  if (!updated) throw new Error('PROFILE_NOT_FOUND');
  return updated;
}
