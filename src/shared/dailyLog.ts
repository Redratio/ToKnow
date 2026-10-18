import type { DailyLog } from './types';

/**
 * 是否算一次真实打卡：任一打卡指标（睡眠/精力/心情/专注）非 null。
 * 复盘 fallback 只追加 `note`，四项指标均为 null，因此不应显示打卡状态。
 */
export function hasCheckin(log: DailyLog | null | undefined): boolean {
  if (!log) return false;
  return (
    log.sleepHours !== null ||
    log.energy !== null ||
    log.mood !== null ||
    log.focusSelf !== null
  );
}
