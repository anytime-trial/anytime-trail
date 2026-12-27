/** 値をログに出してはいけない項目名（認証ヘッダーや鍵）。`inputTokens` のような集計値は含めない。 */
const SECRET_KEY =
  /^(?:(?:proxy-)?authorization|(?:set-)?cookie|token|jwt|credentials?|.*(?:password|passwd|secret|api[-_]?key|private[-_]?key|role[-_]?key|(?:access|refresh|auth|id|bearer)[-_]?token))$/i;

function redactSecret(key: string, value: unknown): unknown {
  return SECRET_KEY.test(key) ? '[REDACTED]' : value;
}

/**
 * 型の分からない値（catch した値・設定の不正値など）を、ログやメッセージに載せる文字列にする。
 *
 * `String(value)` は、Supabase のエラーのような Error でないオブジェクトを `[object Object]` にし、
 * 原因がログに残らない。認証情報の項目は伏せる。JSON にできないもの（循環参照など）だけ、型名の表記へ縮退する。
 */
export function describeUnknown(value: unknown): string {
  if (typeof value !== 'object' || value === null) return String(value);
  if (value instanceof Error) return String(value);
  try {
    return JSON.stringify(value, redactSecret) ?? Object.prototype.toString.call(value);
  } catch {
    return Object.prototype.toString.call(value);
  }
}
