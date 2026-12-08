const WEEK_SHORT = ['日', '一', '二', '三', '四', '五', '六'];

function pad(value: number): string {
  return value < 10 ? `0${value}` : `${value}`;
}

export function toDateKey(date: Date = new Date()): string {
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}

export function todayKey(): string {
  return toDateKey();
}

export function parseDateKey(key: string): Date {
  const [year, month, day] = key.split('-').map(Number);
  return new Date(year, month - 1, day, 12, 0, 0, 0);
}

export function addDays(key: string, days: number): string {
  const date = parseDateKey(key);
  date.setDate(date.getDate() + days);
  return toDateKey(date);
}

export function getTodayLabel(): string {
  const date = new Date();
  return `${date.getMonth() + 1}月${date.getDate()}日 周${WEEK_SHORT[date.getDay()]}`;
}

export function lastNDays(count: number): { date: string; label: string }[] {
  const today = todayKey();
  return Array.from({ length: count }, (_, index) => {
    const date = addDays(today, index - (count - 1));
    const parsed = parseDateKey(date);
    return { date, label: `周${WEEK_SHORT[parsed.getDay()]}` };
  });
}
