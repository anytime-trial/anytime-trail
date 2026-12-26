import { hasTopLevelLimit, isMutationSql } from "@anytime-markdown/database-core";

const LEADING_COMMENTS = /^(?:\s+|--[^\n]*(?:\n|$)|\/\*[\s\S]*?\*\/)*/;

/** コメントと空白を飛ばした先頭のキーワードを大文字で返す。 */
function firstKeyword(sql: string): string {
  const body = sql.slice(LEADING_COMMENTS.exec(sql)?.[0].length ?? 0);
  return /^[A-Za-z]+/.exec(body)?.[0].toUpperCase() ?? "";
}

/** LIMIT を後置できる文（SELECT、または本体が SELECT の WITH）か。 */
function acceptsTrailingLimit(sql: string): boolean {
  const keyword = firstKeyword(sql);
  if (keyword === "SELECT") return true;
  return keyword === "WITH" && !isMutationSql(sql);
}

/**
 * 結果の取り過ぎを防ぐ LIMIT を、付けられる文にだけ付ける。
 *
 * DDL・PRAGMA・INSERT ... RETURNING などは LIMIT を後置すると構文エラーになるため変えない。
 * 既に末尾へ LIMIT がある文も変えない。
 */
export function applyRowLimit(sql: string, limit: number): string {
  if (!acceptsTrailingLimit(sql) || hasTopLevelLimit(sql)) return sql;
  const trimmed = sql.trim();
  const body = trimmed.endsWith(";") ? trimmed.slice(0, -1).trimEnd() : trimmed;
  return `${body} LIMIT ${limit}`;
}
