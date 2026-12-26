import { mkdtempSync, copyFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import Database from 'better-sqlite3';
import { BetterSqlite3Adapter } from '../BetterSqlite3Adapter';

const FIXTURE = join(__dirname, 'fixtures', 'sample.sqlite');

function withTempDb(): { path: string; cleanup: () => void } {
  const dir = mkdtempSync(join(tmpdir(), 'amd-db-'));
  const path = join(dir, 'sample.sqlite');
  copyFileSync(FIXTURE, path);
  return { path, cleanup: () => rmSync(dir, { recursive: true, force: true }) };
}

/** FK を持つテーブルを含む一時 DB を作成する */
function withFkDb(): { path: string; cleanup: () => void } {
  const dir = mkdtempSync(join(tmpdir(), 'amd-db-fk-'));
  const path = join(dir, 'fk.sqlite');
  const db = new Database(path);
  db.exec(`
    PRAGMA foreign_keys = ON;
    CREATE TABLE departments (
      id INTEGER PRIMARY KEY,
      name TEXT NOT NULL
    );
    CREATE TABLE employees (
      id INTEGER PRIMARY KEY,
      dept_id INTEGER NOT NULL REFERENCES departments(id) ON DELETE CASCADE,
      name TEXT NOT NULL
    );
    CREATE TABLE contracts (
      id INTEGER PRIMARY KEY,
      dept_id INTEGER NOT NULL REFERENCES departments
    );
    CREATE VIEW v_dept_count AS
      SELECT dept_id, COUNT(*) AS cnt FROM employees GROUP BY dept_id;
    INSERT INTO departments VALUES (1, 'Eng');
    INSERT INTO employees VALUES (1, 1, 'Alice');
    INSERT INTO contracts VALUES (1, 1);
  `);
  db.close();
  return { path, cleanup: () => rmSync(dir, { recursive: true, force: true }) };
}

/** BLOB・NULL・object を含む行を持つ一時 DB を作成する */
function withSpecialCellDb(): { path: string; cleanup: () => void } {
  const dir = mkdtempSync(join(tmpdir(), 'amd-db-cell-'));
  const path = join(dir, 'cell.sqlite');
  const db = new Database(path);
  db.exec(`
    CREATE TABLE items (
      id INTEGER PRIMARY KEY,
      data BLOB,
      label TEXT
    );
    INSERT INTO items VALUES (1, NULL, 'no-blob');
  `);
  const stmt = db.prepare('INSERT INTO items VALUES (?, ?, ?)');
  stmt.run(2, Buffer.from([0xde, 0xad, 0xbe]), 'blob-row');
  db.close();
  return { path, cleanup: () => rmSync(dir, { recursive: true, force: true }) };
}

/**
 * 失敗した Promise のエラーメッセージを返す（成功したら空文字）。
 *
 * SQLite が投げるエラーに `rejects.toThrow` を使わない。native addon はプロセスで 1 度だけ
 * 読み込まれ、エラークラスは最初に読み込んだテストファイルのものに固定される。そのため
 * 別ファイルが先に better-sqlite3 を読み込んだ実行順では、jest が Error と認識せず失敗する。
 */
async function rejectionMessage(p: Promise<unknown>): Promise<string> {
  try {
    await p;
    return '';
  } catch (e) {
    return String((e as { message?: unknown }).message ?? e);
  }
}

describe('BetterSqlite3Adapter', () => {
  it('listSchema returns tables and views', async () => {
    const t = withTempDb();
    const a = new BetterSqlite3Adapter({ filePath: t.path, openMode: 'readonly' });
    const schema = await a.listSchema();
    expect(schema.tables.map((x) => x.name).sort()).toEqual(['posts', 'users']);
    expect(schema.views.map((x) => x.name)).toEqual(['v_user_post_count']);
    await a.dispose();
    t.cleanup();
  });

  it('selectRows returns paginated rows', async () => {
    const t = withTempDb();
    const a = new BetterSqlite3Adapter({ filePath: t.path, openMode: 'readonly' });
    const r = await a.selectRows({ table: 'users', limit: 10, offset: 0 });
    expect(r.columns).toEqual(['id', 'name', 'email']);
    expect(r.rows).toHaveLength(10);
    expect(r.rows[0][1]).toBe('User 1');
    await a.dispose();
    t.cleanup();
  });

  it('countRows returns total row count', async () => {
    const t = withTempDb();
    const a = new BetterSqlite3Adapter({ filePath: t.path, openMode: 'readonly' });
    expect(await a.countRows('users')).toBe(100);
    await a.dispose();
    t.cleanup();
  });

  it('rejects a table that does not exist in selectRows', async () => {
    const t = withTempDb();
    const a = new BetterSqlite3Adapter({ filePath: t.path, openMode: 'readonly' });
    expect(await rejectionMessage(a.selectRows({ table: '1bad', limit: 1, offset: 0 }))).toMatch(
      /no such table/,
    );
    await a.dispose();
    t.cleanup();
  });

  it('executeSql isMutation=false for SELECT', async () => {
    const t = withTempDb();
    const a = new BetterSqlite3Adapter({ filePath: t.path, openMode: 'readwrite' });
    const r = await a.executeSql('SELECT id, name FROM users WHERE id < 4');
    expect(r.isMutation).toBe(false);
    expect(r.rows).toHaveLength(3);
    await a.dispose();
    t.cleanup();
  });

  it('executeSql isMutation=true for INSERT and uncommitted', async () => {
    const t = withTempDb();
    const a = new BetterSqlite3Adapter({ filePath: t.path, openMode: 'readwrite' });
    const r = await a.executeSql("INSERT INTO users(name,email) VALUES ('Alice', 'a@x.com')");
    expect(r.isMutation).toBe(true);
    expect(r.rowsAffected).toBe(1);
    expect(await a.countRows('users')).toBe(101);
    await a.dispose();
    t.cleanup();

    // ROLLBACK されているため別アダプタで再オープンすると 100 件のままであること
    const t2 = withTempDb();
    const a2 = new BetterSqlite3Adapter({ filePath: t2.path, openMode: 'readonly' });
    expect(await a2.countRows('users')).toBe(100);
    await a2.dispose();
    t2.cleanup();
  });

  it('save commits and persists changes', async () => {
    const t = withTempDb();
    const a = new BetterSqlite3Adapter({ filePath: t.path, openMode: 'readwrite' });
    await a.executeSql("INSERT INTO users(name,email) VALUES ('Bob', 'b@x.com')");
    await a.save();
    await a.dispose();
    const a2 = new BetterSqlite3Adapter({ filePath: t.path, openMode: 'readonly' });
    expect(await a2.countRows('users')).toBe(101);
    await a2.dispose();
    t.cleanup();
  });

  it('revert rolls back uncommitted changes', async () => {
    const t = withTempDb();
    const a = new BetterSqlite3Adapter({ filePath: t.path, openMode: 'readwrite' });
    await a.executeSql("INSERT INTO users(name,email) VALUES ('Eve', 'e@x.com')");
    await a.revert();
    expect(await a.countRows('users')).toBe(100);
    await a.dispose();
    t.cleanup();
  });

  it('readonly mode rejects mutation SQL', async () => {
    const t = withTempDb();
    const a = new BetterSqlite3Adapter({ filePath: t.path, openMode: 'readonly' });
    await expect(
      a.executeSql("INSERT INTO users(name,email) VALUES ('X','x@x.com')"),
    ).rejects.toThrow(/read-only/i);
    await a.dispose();
    t.cleanup();
  });

  it('constructor with nativeBinding option passes it to better-sqlite3', async () => {
    // nativeBinding を指定したときのパス (L44) をカバーする。
    const t = withTempDb();
    const nativeBinding = join(
      __dirname,
      '../../../../node_modules/better-sqlite3/build/Release/better_sqlite3.node',
    );
    const a = new BetterSqlite3Adapter({
      filePath: t.path,
      openMode: 'readonly',
      nativeBinding,
    });
    expect(await a.countRows('users')).toBe(100);
    await a.dispose();
    t.cleanup();
  });

  it('reopening in readwrite after save still reads the table', async () => {
    const t = withTempDb();
    const a1 = new BetterSqlite3Adapter({ filePath: t.path, openMode: 'readwrite' });
    await a1.save();
    await a1.dispose();
    const a2 = new BetterSqlite3Adapter({ filePath: t.path, openMode: 'readwrite' });
    expect(await a2.countRows('users')).toBe(100);
    await a2.dispose();
    t.cleanup();
  });

  it('save is no-op when not in transaction (readonly mode)', async () => {
    const t = withTempDb();
    const a = new BetterSqlite3Adapter({ filePath: t.path, openMode: 'readonly' });
    // readonly mode では inTransaction=false → save() は早期リターン
    await expect(a.save()).resolves.toBeUndefined();
    await a.dispose();
    t.cleanup();
  });

  it('revert is no-op when not in transaction (readonly mode)', async () => {
    const t = withTempDb();
    const a = new BetterSqlite3Adapter({ filePath: t.path, openMode: 'readonly' });
    await expect(a.revert()).resolves.toBeUndefined();
    await a.dispose();
    t.cleanup();
  });

  it('listSchema includes foreignKeys when table has FK constraints', async () => {
    const t = withFkDb();
    const a = new BetterSqlite3Adapter({ filePath: t.path, openMode: 'readonly' });
    const schema = await a.listSchema();
    const empTable = schema.tables.find((tbl) => tbl.name === 'employees');
    expect(empTable).toBeDefined();
    expect(empTable?.foreignKeys).toBeDefined();
    expect(empTable?.foreignKeys).toHaveLength(1);
    expect(empTable?.foreignKeys![0]).toMatchObject({
      fromColumn: 'dept_id',
      toTable: 'departments',
    });
    // departments テーブルは FK なし → foreignKeys undefined
    const deptTable = schema.tables.find((tbl) => tbl.name === 'departments');
    expect(deptTable?.foreignKeys).toBeUndefined();
    // contracts テーブル: REFERENCES departments（列名省略） → fk.to = null → toColumn = ''
    const contractsTable = schema.tables.find((tbl) => tbl.name === 'contracts');
    expect(contractsTable?.foreignKeys).toBeDefined();
    expect(contractsTable?.foreignKeys![0].toColumn).toBe('');
    // views には foreignKeys が付かない
    const view = schema.views.find((v) => v.name === 'v_dept_count');
    expect(view).toBeDefined();
    expect(view?.foreignKeys).toBeUndefined();
    await a.dispose();
    t.cleanup();
  });

  it('selectRows formats NULL as empty string and BLOB as <BLOB:Nb>', async () => {
    const t = withSpecialCellDb();
    const a = new BetterSqlite3Adapter({ filePath: t.path, openMode: 'readonly' });
    const r = await a.selectRows({ table: 'items', limit: 10, offset: 0 });
    // id=1: data=NULL → ''
    const nullRow = r.rows.find((row) => row[0] === '1');
    expect(nullRow?.[1]).toBe('');
    // id=2: data=BLOB(3 bytes) → '<BLOB:3b>'
    const blobRow = r.rows.find((row) => row[0] === '2');
    expect(blobRow?.[1]).toBe('<BLOB:3b>');
    await a.dispose();
    t.cleanup();
  });
});

describe('BetterSqlite3Adapter: 閲覧だけでは DB を占有・変更しない', () => {
  const INSERT_USER = "INSERT INTO users(name,email) VALUES ('Zed', 'z@x.com')";

  it('readwrite で開いているだけなら他の接続が書き込める', async () => {
    const t = withTempDb();
    const a = new BetterSqlite3Adapter({ filePath: t.path, openMode: 'readwrite' });
    await a.listSchema();
    await a.executeSql('SELECT COUNT(*) FROM users');
    const other = new Database(t.path, { timeout: 0 });
    expect(() => other.exec(INSERT_USER)).not.toThrow();
    other.close();
    await a.dispose();
    t.cleanup();
  });

  it('readwrite で開いても journal_mode を書き換えない', async () => {
    const t = withTempDb();
    const readMode = (): unknown => {
      const db = new Database(t.path, { readonly: true });
      const mode = db.pragma('journal_mode', { simple: true });
      db.close();
      return mode;
    };
    const before = readMode();
    const a = new BetterSqlite3Adapter({ filePath: t.path, openMode: 'readwrite' });
    await a.listSchema();
    await a.dispose();
    expect(readMode()).toBe(before);
    t.cleanup();
  });

  it('保存または取り消しの後は書き込みロックを手放す', async () => {
    const t = withTempDb();
    const a = new BetterSqlite3Adapter({ filePath: t.path, openMode: 'readwrite' });
    const other = new Database(t.path, { timeout: 0 });

    await a.executeSql(INSERT_USER);
    let lockError = '';
    try {
      other.exec(INSERT_USER);
    } catch (e) {
      lockError = String((e as { message?: unknown }).message ?? e);
    }
    expect(lockError).toMatch(/locked|busy/i);
    await a.save();
    expect(() => other.exec(INSERT_USER)).not.toThrow();

    await a.executeSql(INSERT_USER);
    await a.revert();
    expect(() => other.exec(INSERT_USER)).not.toThrow();

    other.close();
    expect(await a.countRows('users')).toBe(103);
    await a.dispose();
    t.cleanup();
  });

  it('実行に失敗した変更文は書き込みロックを残さない', async () => {
    const t = withTempDb();
    const a = new BetterSqlite3Adapter({ filePath: t.path, openMode: 'readwrite' });
    expect(await rejectionMessage(a.executeSql('VACUUM'))).toMatch(/VACUUM/i);
    const other = new Database(t.path, { timeout: 0 });
    expect(() => other.exec(INSERT_USER)).not.toThrow();
    other.close();
    await a.dispose();
    t.cleanup();
  });
});

describe('BetterSqlite3Adapter: 変更の検知', () => {
  it('INSERT ... RETURNING は行を返し、isMutation=true になる', async () => {
    const t = withTempDb();
    const a = new BetterSqlite3Adapter({ filePath: t.path, openMode: 'readwrite' });
    const r = await a.executeSql(
      "INSERT INTO users(name,email) VALUES ('Ret', 'r@x.com') RETURNING name",
    );
    expect(r.rows).toEqual([['Ret']]);
    expect(r.isMutation).toBe(true);
    await a.dispose();
    t.cleanup();
  });

  it('PRAGMA user_version = n は isMutation=true になり、取り消しで戻る', async () => {
    const t = withTempDb();
    const a = new BetterSqlite3Adapter({ filePath: t.path, openMode: 'readwrite' });
    const r = await a.executeSql('PRAGMA user_version = 42');
    expect(r.isMutation).toBe(true);
    await a.revert();
    const after = await a.executeSql('PRAGMA user_version');
    expect(after.rows).toEqual([['0']]);
    expect(after.isMutation).toBe(false);
    await a.dispose();
    t.cleanup();
  });

  it.each([
    'BEGIN', 'COMMIT', 'ROLLBACK', 'END', 'SAVEPOINT s1', 'RELEASE s1', '-- c\n commit;',
    ';COMMIT', '/* -- */ COMMIT', ' ; ;ROLLBACK',
  ])(
    'トランザクション制御文 %s の直接実行を拒否する',
    async (sql) => {
      const t = withTempDb();
      const a = new BetterSqlite3Adapter({ filePath: t.path, openMode: 'readwrite' });
      await a.executeSql("INSERT INTO users(name,email) VALUES ('Tx', 't@x.com')");
      await expect(a.executeSql(sql)).rejects.toThrow(/transaction control/i);
      // 拒否後も保存が成立する（トランザクションの状態がずれていない）
      await expect(a.save()).resolves.toBeUndefined();
      expect(await a.countRows('users')).toBe(101);
      await a.dispose();
      t.cleanup();
    },
  );

  it('readonly では RETURNING 付きの書き込みも拒否する', async () => {
    const t = withTempDb();
    const a = new BetterSqlite3Adapter({ filePath: t.path, openMode: 'readonly' });
    await expect(a.executeSql('PRAGMA user_version = 1')).rejects.toThrow(/read-only/i);
    await a.dispose();
    t.cleanup();
  });
});

describe('BetterSqlite3Adapter: 英数字以外を含むテーブル名', () => {
  function withOddNamesDb(): { path: string; cleanup: () => void } {
    const dir = mkdtempSync(join(tmpdir(), 'amd-db-odd-'));
    const path = join(dir, 'odd.sqlite');
    const db = new Database(path);
    db.exec(`
      CREATE TABLE "order-items" (id INTEGER PRIMARY KEY, qty INTEGER);
      CREATE TABLE "注文" (id INTEGER PRIMARY KEY, "order-item_id" INTEGER REFERENCES "order-items"(id));
      CREATE TABLE "we""ird; DROP TABLE plain; --" (id INTEGER PRIMARY KEY);
      CREATE TABLE plain (id INTEGER PRIMARY KEY);
      INSERT INTO "order-items" VALUES (1, 2), (2, 5);
      INSERT INTO "注文" VALUES (1, 1);
      INSERT INTO plain VALUES (1);
    `);
    db.close();
    return { path, cleanup: () => rmSync(dir, { recursive: true, force: true }) };
  }

  it('listSchema は該当テーブルも他のテーブルも返す', async () => {
    const t = withOddNamesDb();
    const a = new BetterSqlite3Adapter({ filePath: t.path, openMode: 'readonly' });
    const schema = await a.listSchema();
    expect(schema.tables.map((x) => x.name).sort()).toEqual(
      ['order-items', 'plain', 'we"ird; DROP TABLE plain; --', '注文'].sort(),
    );
    const orders = schema.tables.find((x) => x.name === '注文');
    expect(orders?.columns.map((c) => c.name)).toEqual(['id', 'order-item_id']);
    expect(orders?.foreignKeys).toEqual([
      { fromColumn: 'order-item_id', toTable: 'order-items', toColumn: 'id' },
    ]);
    await a.dispose();
    t.cleanup();
  });

  it('selectRows と countRows が該当テーブルを読める', async () => {
    const t = withOddNamesDb();
    const a = new BetterSqlite3Adapter({ filePath: t.path, openMode: 'readonly' });
    expect(await a.countRows('order-items')).toBe(2);
    const r = await a.selectRows({ table: '注文', limit: 10, offset: 0 });
    expect(r.rows).toEqual([['1', '1']]);
    await a.dispose();
    t.cleanup();
  });

  it('引用符を含むテーブル名を渡しても別の文として実行されない', async () => {
    const t = withOddNamesDb();
    const a = new BetterSqlite3Adapter({ filePath: t.path, openMode: 'readwrite' });
    expect(await a.countRows('we"ird; DROP TABLE plain; --')).toBe(0);
    expect(
      await rejectionMessage(
        a.selectRows({ table: 'plain"; DROP TABLE plain; --', limit: 1, offset: 0 }),
      ),
    ).toMatch(/no such table/i);
    expect(await a.countRows('plain')).toBe(1);
    await a.dispose();
    t.cleanup();
  });

  it('空文字や NUL を含むテーブル名は拒否する', async () => {
    const t = withOddNamesDb();
    const a = new BetterSqlite3Adapter({ filePath: t.path, openMode: 'readonly' });
    await expect(a.countRows('')).rejects.toThrow(/invalid identifier/i);
    await expect(a.countRows('a\u0000b')).rejects.toThrow(/invalid identifier/i);
    await a.dispose();
    t.cleanup();
  });
});

describe('BetterSqlite3Adapter: 参照だけの文は書き込み扱いにしない', () => {
  it.each(['PRAGMA journal_mode', 'EXPLAIN INSERT INTO users(name,email) VALUES (1, 2)'])(
    'readwrite で %p を実行しても、未保存にならずロックも取らない',
    async (sql) => {
      const t = withTempDb();
      const a = new BetterSqlite3Adapter({ filePath: t.path, openMode: 'readwrite' });
      const r = await a.executeSql(sql);
      expect(r.isMutation).toBe(false);
      const other = new Database(t.path, { timeout: 0 });
      expect(() =>
        other.exec("INSERT INTO users(name,email) VALUES ('O', 'o@x.com')"),
      ).not.toThrow();
      other.close();
      await a.dispose();
      t.cleanup();
    },
  );

  it.each(['PRAGMA journal_mode', 'EXPLAIN INSERT INTO users(name,email) VALUES (1, 2)'])(
    'readonly でも %p を実行できる',
    async (sql) => {
      const t = withTempDb();
      const a = new BetterSqlite3Adapter({ filePath: t.path, openMode: 'readonly' });
      expect(await rejectionMessage(a.executeSql(sql))).toBe('');
      await a.dispose();
      t.cleanup();
    },
  );
});

describe('BetterSqlite3Adapter: SQLite がトランザクションを取り消したとき', () => {
  it('先行する未保存の変更も消えたことをエラーで知らせ、保存を成功扱いにしない', async () => {
    const t = withTempDb();
    const a = new BetterSqlite3Adapter({ filePath: t.path, openMode: 'readwrite' });
    await a.executeSql("INSERT INTO users(name,email) VALUES ('First', 'f@x.com')");
    // id=1 は既にあるので主キー違反になり、OR ROLLBACK がトランザクション全体を取り消す
    const message = await rejectionMessage(
      a.executeSql("INSERT OR ROLLBACK INTO users(id,name,email) VALUES (1, 'Dup', 'd@x.com')"),
    );
    expect(message).toMatch(/earlier unsaved changes were discarded/i);
    expect(await a.countRows('users')).toBe(100);
    // 取り消されたことは通知済みなので、以後の保存は何もせず成功してよい
    await expect(a.save()).resolves.toBeUndefined();
    await a.dispose();
    t.cleanup();
  });
});
