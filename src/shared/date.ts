/**
 * 严格校验 `YYYY-MM-DD` 且必须是真实日历日。
 * 拒绝 `2026-13-40`、`2026-02-31`、`2026-1-5` 等格式或日期。
 */
export function isCalendarDate(value: unknown): value is string {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) {
    return false;
  }
  const parsed = new Date(`${value}T00:00:00Z`);
  return (
    !Number.isNaN(parsed.getTime()) &&
    parsed.toISOString().slice(0, 10) === value
  );
}

export function getStudyDate(now: Date, boundaryHour = 4): string {
  const d = new Date(now.getTime());
  if (d.getHours() < boundaryHour) {
    d.setDate(d.getDate() - 1);
  }
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

export function daysBetween(fromDate: string, toDate: string): number {
  const from = Date.parse(`${fromDate}T00:00:00`);
  const to = Date.parse(`${toDate}T00:00:00`);
  return Math.max(0, Math.round((to - from) / 86_400_000));
}
