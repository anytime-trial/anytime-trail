import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { BetterSqlite3CaravanDb } from '../../connection/BetterSqlite3CaravanDb';
import { EXPECTED_MIGRATION_COUNTS, runMigrations } from '../runner';

// 044（MCP が書いた判断記録の削除）は、caravan-book.db を退避してから当てる手順が決まるまで MIGRATIONS に
// 登録しない（runner.ts のコメント参照）。登録するときは、このテストを意図して書き換える。

describe('runner: 登録を見送っている migration', () => {
  let tmpDir: string;
  let db: BetterSqlite3CaravanDb;

  beforeEach(() => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'runner-unreg-test-'));
    db = new BetterSqlite3CaravanDb({ filePath: path.join(tmpDir, 'caravan-book.db') });
  });

  afterEach(() => {
    db.close();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  it('044 と、別の作業が使う 051・052 だけが未登録で、最新は 054', () => {
    runMigrations(db);
    const versions = (db.exec('SELECT version FROM _migrations ORDER BY version')[0]?.values ?? []).map((r) =>
      Number(r[0]),
    );
    expect(versions).toEqual(Array.from({ length: 54 }, (_, i) => i + 1).filter((v) => ![44, 51, 52].includes(v)));
    expect(EXPECTED_MIGRATION_COUNTS[1]).toBe(51);
  });
});
