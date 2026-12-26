import { isMutationSql } from '../sqlMutationCheck';

describe('isMutationSql', () => {
  it.each([
    'INSERT INTO t VALUES (1)',
    'UPDATE t SET a=1',
    'DELETE FROM t',
    'DROP TABLE t',
    'CREATE TABLE t(a)',
    'ALTER TABLE t ADD COLUMN x INTEGER',
    'TRUNCATE TABLE t',
    'REPLACE INTO t VALUES (1)',
    '  insert into t values (1)',
  ])('detects mutation: %s', (sql) => expect(isMutationSql(sql)).toBe(true));

  it.each([
    'SELECT * FROM t',
    'EXPLAIN SELECT * FROM t',
    'PRAGMA table_info(t)',
    'WITH x AS (SELECT 1) SELECT * FROM x',
    '',
  ])('returns false: %s', (sql) => expect(isMutationSql(sql)).toBe(false));

  it('returns false for whitespace-only input (post-strip empty path)', () => {
    expect(isMutationSql('   ')).toBe(false);
  });

  it('returns false for only-comments input (strip path leaves empty)', () => {
    expect(isMutationSql('-- only a comment\n/* another */')).toBe(false);
  });

  it('handles WITH with nested parentheses without crashing (paren depth branch)', () => {
    expect(
      isMutationSql('WITH cte AS (SELECT (1 + (2 * 3))) SELECT * FROM cte'),
    ).toBe(false);
  });

  it('handles WITH starting with parenthesized expression that triggers ) depth-decrement branch', () => {
    // "WITH (" causes depth++ on '(', then content chars skip at depth>0,
    // ')' causes depth-- (the uncovered branch at L23-24), then at depth=0 SELECT is detected.
    expect(isMutationSql('WITH (nested (data)) SELECT 1')).toBe(false);
  });

  it('handles ATTACH and DETACH as mutation', () => {
    expect(isMutationSql('ATTACH DATABASE "other.db" AS other')).toBe(true);
    expect(isMutationSql('DETACH DATABASE other')).toBe(true);
  });

  it('handles REINDEX and VACUUM as mutation', () => {
    expect(isMutationSql('REINDEX')).toBe(true);
    expect(isMutationSql('VACUUM')).toBe(true);
  });

  it('strips line comments before checking keyword', () => {
    expect(isMutationSql('-- drop table\nSELECT * FROM t')).toBe(false);
    expect(isMutationSql('-- comment\nINSERT INTO t VALUES (1)')).toBe(true);
  });

  it('strips block comments before checking keyword', () => {
    expect(isMutationSql('/* delete all */ SELECT 1')).toBe(false);
    expect(isMutationSql('/* comment */ UPDATE t SET a=1')).toBe(true);
  });

  it.each([
    'WITH x AS (SELECT 1) INSERT INTO t SELECT * FROM x',
    'WITH x AS (SELECT 1) UPDATE t SET a = 1',
    'WITH x AS (SELECT 1) DELETE FROM t',
    'WITH x AS (SELECT 1), y AS (SELECT 2) REPLACE INTO t SELECT * FROM x',
  ])('WITH 句に続く書き込み %p を書き込みと判定する', (sql) => {
    expect(isMutationSql(sql)).toBe(true);
  });

  it('WITH 句の中に書き込みの語を含む列名があっても、本体が SELECT なら読み取りと判定する', () => {
    expect(isMutationSql('WITH x AS (SELECT 1 AS delete_flag) SELECT * FROM x')).toBe(false);
  });
});
