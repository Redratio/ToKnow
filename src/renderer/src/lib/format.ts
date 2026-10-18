const MONTHS = [
  '一月',
  '二月',
  '三月',
  '四月',
  '五月',
  '六月',
  '七月',
  '八月',
  '九月',
  '十月',
  '十一月',
  '十二月'
];

const WEEKDAYS = [
  '星期日',
  '星期一',
  '星期二',
  '星期三',
  '星期四',
  '星期五',
  '星期六'
];

function dayName(day: number): string {
  if (day < 10) return `${['', '一', '二', '三', '四', '五', '六', '七', '八', '九'][day]}日`;
  if (day === 10) return '十日';
  if (day < 20) {
    const ones = ['', '一', '二', '三', '四', '五', '六', '七', '八', '九'];
    return `十${ones[day - 10]}日`;
  }
  if (day === 20) return '二十日';
  if (day === 30) return '三十日';
  if (day === 31) return '三十一日';
  const ones = ['', '一', '二', '三', '四', '五', '六', '七', '八', '九'];
  return `二十${ones[day - 20]}日`;
}

/**
 * 把 `YYYY-MM-DD` 格式化为 `十月十八日 · 星期日`。
 * 用本地日历解析，避免 `new Date('YYYY-MM-DD')` 的 UTC 偏移。
 */
export function formatChineseDate(date: string): string {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(date);
  if (!match) throw new Error('INVALID_DATE');

  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const parsed = new Date(year, month - 1, day);

  if (
    parsed.getFullYear() !== year ||
    parsed.getMonth() + 1 !== month ||
    parsed.getDate() !== day
  ) {
    throw new Error('INVALID_DATE');
  }

  return `${MONTHS[month - 1]}${dayName(day)} · ${WEEKDAYS[parsed.getDay()]}`;
}
