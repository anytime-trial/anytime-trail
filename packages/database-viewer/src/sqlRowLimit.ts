import { analyzeSqlStatement, hasTopLevelLimit } from "@anytime-markdown/database-core";

/**
 * 結果の取り過ぎを防ぐ LIMIT を、付けられる文にだけ付ける。
 *
 * 付けるのは SELECT と、本体が SELECT の WITH だけである。DDL・PRAGMA・VALUES・
 * INSERT ... RETURNING は LIMIT を後置すると構文エラーになり、WITH に続く INSERT は
 * 構文エラーにならないまま登録件数が減る。判定できない文も変えない。
 * 既に末尾へ LIMIT がある文も変えない。
 */
export function applyRowLimit(sql: string, limit: number): string {
  const info = analyzeSqlStatement(sql);
  if (info.explain || info.keyword !== "SELECT") return sql;
  // 末尾のコメントと `;` を除いてから付ける。行コメントの後ろへ付けると LIMIT がコメントに飲まれる。
  const body = sql.slice(0, info.contentEnd);
  if (hasTopLevelLimit(body)) return sql;
  return `${body.trimStart()} LIMIT ${limit}`;
}
