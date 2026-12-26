import { applyRowLimit } from "../sqlRowLimit";

describe("applyRowLimit", () => {
  it.each([
    ["SELECT * FROM t", "SELECT * FROM t LIMIT 10"],
    ["select * from t;", "select * from t LIMIT 10"],
    ["  SELECT 1 ;  ", "SELECT 1 LIMIT 10"],
    ["-- c\nSELECT * FROM t", "-- c\nSELECT * FROM t LIMIT 10"],
    ["WITH x AS (SELECT 1) SELECT * FROM x", "WITH x AS (SELECT 1) SELECT * FROM x LIMIT 10"],
  ])("行を返す文 %p に LIMIT を付ける", (sql, expected) => {
    expect(applyRowLimit(sql, 10)).toBe(expected);
  });

  it.each([
    "SELECT * FROM t LIMIT 5",
    "SELECT * FROM t LIMIT 5 OFFSET 2;",
  ])("既に LIMIT のある文 %p は変えない", (sql) => {
    expect(applyRowLimit(sql, 10)).toBe(sql);
  });

  it.each([
    "CREATE TABLE t(a)",
    "DROP TABLE t",
    "ALTER TABLE t ADD COLUMN b",
    "PRAGMA table_info(t)",
    "INSERT INTO t(a) VALUES (1) RETURNING *",
    "UPDATE t SET a = 1",
    "DELETE FROM t",
    "WITH x AS (SELECT 1) INSERT INTO t SELECT * FROM x",
    "EXPLAIN QUERY PLAN SELECT * FROM t",
    "/* c */ create table t(a);",
  ])("SELECT 以外の文 %p は変えない", (sql) => {
    expect(applyRowLimit(sql, 10)).toBe(sql);
  });
});
