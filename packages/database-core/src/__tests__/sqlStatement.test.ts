import { analyzeSqlStatement } from '../sqlStatement';
import { isMutationSql, isTransactionControlSql } from '../sqlMutationCheck';

describe('analyzeSqlStatement', () => {
  it.each([
    ['SELECT 1', 'SELECT'],
    ['  select 1', 'SELECT'],
    [';COMMIT', 'COMMIT'],
    [' ; ; rollback', 'ROLLBACK'],
    ['/* -- */ COMMIT', 'COMMIT'],
    ['-- c\n/* d */ ; insert into t values (1)', 'INSERT'],
    ['WITH x AS (SELECT 1) SELECT * FROM x', 'SELECT'],
    ['WITH x AS (SELECT 1) INSERT INTO t SELECT * FROM x', 'INSERT'],
    ["WITH c AS (SELECT '(') INSERT INTO dst SELECT * FROM src", 'INSERT'],
    ['WITH c AS (SELECT ")" FROM "a(b") DELETE FROM t', 'DELETE'],
    ['WITH c AS (SELECT 1) VALUES (1)', 'VALUES'],
    ['WITH RECURSIVE c(n) AS (SELECT 1 UNION ALL SELECT n + 1 FROM c) SELECT * FROM c', 'SELECT'],
    ['EXPLAIN QUERY PLAN SELECT * FROM t', 'SELECT'],
    ['explain insert into t values (1)', 'INSERT'],
    ['', ''],
    ['-- only a comment', ''],
  ])('%p の種別は %p', (sql, keyword) => {
    expect(analyzeSqlStatement(sql).keyword).toBe(keyword);
  });

  it('EXPLAIN の有無を返す', () => {
    expect(analyzeSqlStatement('EXPLAIN INSERT INTO t VALUES (1)').explain).toBe(true);
    expect(analyzeSqlStatement('INSERT INTO t VALUES (1)').explain).toBe(false);
  });

  it.each([
    ['PRAGMA journal_mode', false],
    ['PRAGMA journal_mode;', false],
    ['PRAGMA journal_mode = WAL', true],
    ['PRAGMA table_info(t)', true],
  ])('%p の代入・呼び出しの有無は %p', (sql, expected) => {
    expect(analyzeSqlStatement(sql).hasAssignmentOrCall).toBe(expected);
  });

  it.each([
    ['SELECT * FROM t -- memo', 'SELECT * FROM t'],
    ['SELECT 1; /* c */', 'SELECT 1'],
    ['SELECT 1 ;  ', 'SELECT 1'],
    ["SELECT '-- not a comment' ;", "SELECT '-- not a comment'"],
  ])('%p の本文は %p で終わる', (sql, body) => {
    expect(sql.slice(0, analyzeSqlStatement(sql).contentEnd)).toBe(body);
  });
});

describe('isTransactionControlSql', () => {
  it.each([';COMMIT', '/* -- */ COMMIT', ' ;; -- x\n ROLLBACK', 'begin', 'End', 'SAVEPOINT s', 'RELEASE s'])(
    '%p をトランザクション制御文と判定する',
    (sql) => {
      expect(isTransactionControlSql(sql)).toBe(true);
    },
  );

  it.each(['SELECT 1', "SELECT 'COMMIT'", 'INSERT INTO t VALUES (1)', '', 'EXPLAIN COMMIT'])(
    '%p はトランザクション制御文と判定しない',
    (sql) => {
      expect(isTransactionControlSql(sql)).toBe(false);
    },
  );
});

describe('isMutationSql: 文字列と EXPLAIN', () => {
  it('CTE 内の文字列に括弧があっても、本体の INSERT を書き込みと判定する', () => {
    expect(isMutationSql("WITH c AS (SELECT '(') INSERT INTO dst SELECT * FROM src")).toBe(true);
  });

  it('EXPLAIN 付きの書き込みは、実行されないので書き込みと判定しない', () => {
    expect(isMutationSql('EXPLAIN INSERT INTO t VALUES (1)')).toBe(false);
  });
});
