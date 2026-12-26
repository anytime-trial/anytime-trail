const VALID = /^[A-Za-z_]\w*$/;

export function isSafeIdentifier(name: unknown): name is string {
  if (typeof name !== 'string' || name.length === 0) return false;
  if (!VALID.test(name)) return false;
  if (name.toLowerCase().startsWith('sqlite_')) return false;
  return true;
}

export function assertSafeIdentifier(name: unknown): string {
  if (!isSafeIdentifier(name)) {
    throw new Error(`unsafe identifier: ${JSON.stringify(name)}`);
  }
  return name;
}

/**
 * 識別子を SQL へ埋め込める形に引用する（`"` で囲み、内部の `"` を二重化する）。
 *
 * 名前を許可リストで絞る assertSafeIdentifier と違い、ハイフンや非 ASCII を含む
 * 実在のテーブル名も扱える。SQLite が識別子として保持できない空文字と NUL だけを拒否する。
 */
export function quoteIdentifier(name: unknown): string {
  if (typeof name !== 'string' || name.length === 0 || name.includes('\u0000')) {
    throw new Error(`invalid identifier: ${JSON.stringify(name)}`);
  }
  return `"${name.replaceAll('"', '""')}"`;
}
