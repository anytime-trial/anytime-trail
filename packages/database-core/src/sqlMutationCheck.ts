import { analyzeSqlStatement } from './sqlStatement';

const MUTATION_KEYWORDS = new Set([
  'INSERT', 'UPDATE', 'DELETE', 'DROP', 'CREATE',
  'ALTER', 'TRUNCATE', 'REPLACE', 'ATTACH', 'DETACH',
  'REINDEX', 'VACUUM',
]);

const TRANSACTION_CONTROL_KEYWORDS = new Set([
  'BEGIN', 'COMMIT', 'END', 'ROLLBACK', 'SAVEPOINT', 'RELEASE',
]);

/** 文の先頭語（WITH なら本体の語）から、書き込みの文かを判定する。EXPLAIN 付きは実行されないので読み取り。 */
export function isMutationSql(sql: string): boolean {
  if (!sql) return false;
  const info = analyzeSqlStatement(sql);
  return !info.explain && MUTATION_KEYWORDS.has(info.keyword);
}

/** トランザクションを開始・終了する文（BEGIN / COMMIT / ROLLBACK / SAVEPOINT など）か。 */
export function isTransactionControlSql(sql: string): boolean {
  if (!sql) return false;
  const info = analyzeSqlStatement(sql);
  return !info.explain && TRANSACTION_CONTROL_KEYWORDS.has(info.keyword);
}
