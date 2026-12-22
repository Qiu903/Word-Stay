// 词库版本号比较：按数字段逐段比较，避免 "2026-12-13-10" 被字符串比较判定为小于 "2026-12-13-2"。
// 小于返回 -1，等于返回 0，大于返回 1。
export function compareVersion(left: string, right: string): number {
  const parse = (value: string): number[] =>
    (String(value || '').match(/\d+/g) || []).map((part) => Number(part));
  const a = parse(left);
  const b = parse(right);
  const length = Math.max(a.length, b.length);
  for (let index = 0; index < length; index += 1) {
    const x = a[index] ?? 0;
    const y = b[index] ?? 0;
    if (x !== y) {
      return x > y ? 1 : -1;
    }
  }
  return 0;
}
