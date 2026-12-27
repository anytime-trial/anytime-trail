/**
 * 型の分からない値（catch した値・設定の不正値など）を、ログやメッセージに載せる文字列にする。
 *
 * `String(value)` は、Supabase のエラーのような Error でないオブジェクトを `[object Object]` にし、
 * 原因がログに残らない。JSON にできないもの（循環参照など）だけ、型名の表記へ縮退する。
 */
export function describeUnknown(value: unknown): string {
  if (typeof value !== 'object' || value === null) return String(value);
  if (value instanceof Error) return String(value);
  try {
    return JSON.stringify(value) ?? Object.prototype.toString.call(value);
  } catch {
    return Object.prototype.toString.call(value);
  }
}
