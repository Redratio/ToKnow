import { describe, expect, it } from 'vitest';
import { formatChineseDate } from '../src/renderer/src/lib/format';

describe('formatChineseDate', () => {
  it.each([
    ['2026-10-01', '十月一日 · 星期四'],
    ['2026-10-10', '十月十日 · 星期六'],
    ['2026-10-11', '十月十一日 · 星期日'],
    ['2026-10-18', '十月十八日 · 星期日'],
    ['2026-10-20', '十月二十日 · 星期二'],
    ['2026-10-31', '十月三十一日 · 星期六'],
    ['2026-01-01', '一月一日 · 星期四'],
    ['2026-12-31', '十二月三十一日 · 星期四']
  ])('formats %s as %s', (date, expected) => {
    expect(formatChineseDate(date)).toBe(expected);
  });

  it('rejects malformed or impossible calendar dates', () => {
    expect(() => formatChineseDate('2026-13-01')).toThrow('INVALID_DATE');
    expect(() => formatChineseDate('2026-02-31')).toThrow('INVALID_DATE');
    expect(() => formatChineseDate('2026-1-5')).toThrow('INVALID_DATE');
  });
});
