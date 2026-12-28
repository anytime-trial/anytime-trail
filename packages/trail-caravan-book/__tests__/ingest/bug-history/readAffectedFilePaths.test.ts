import { BetterSqlite3CaravanDb } from '../../../src/db/connection/BetterSqlite3CaravanDb';
import { readAffectedFilePaths } from '../../../src/ingest/bug-history/readAffectedFilePaths';
import { attachTrailDbFromHandle } from '../../../src/db/attach';
import { noopLogger } from '../../../src/logger';
import { openCaravanBookDb } from '../../../src/db/connection';
import * as os from 'os';
import * as path from 'path';
import * as fs from 'fs';

function makeTmpPath(suffix = '') {
  return path.join(os.tmpdir(), `rafp-test-${process.pid}-${Date.now()}${suffix}.db`);
}

async function buildTestDb(commitSha: string, filePaths: string[], repoName = 'anytime-markdown') {
  const tmpPath = makeTmpPath();

  // 1. Open trail-caravan-book DB
  const { db, close: closeMain } = await openCaravanBookDb(tmpPath);

  // 2. Build trail DB in-memory using sql.js and attach via handle
  // Phase H-4: trail.activity_commit_files から repo_name 列を撤去した。repo 帰属は repo_id で表現し、
  // readAffectedFilePaths は trail.activity_repos を JOIN して repo_name → repo_id を解決する。
  const trailHandle = BetterSqlite3CaravanDb.openInCaravan();
  trailHandle.run('PRAGMA foreign_keys = ON');
  trailHandle.run(`CREATE TABLE activity_repos (
    repo_id INTEGER PRIMARY KEY,
    repo_name TEXT NOT NULL UNIQUE,
    created_at TEXT NOT NULL
  ) STRICT`);
  trailHandle.run(
    `INSERT INTO activity_repos (repo_name, created_at) VALUES (?, '2026-01-01T00:00:00.000Z')`,
    [repoName]
  );
  const repoIdRow = trailHandle.exec('SELECT repo_id FROM activity_repos WHERE repo_name = ?', [repoName]);
  const repoId = Number(repoIdRow[0]?.values?.[0]?.[0] ?? 0);
  trailHandle.run(`CREATE TABLE activity_commit_files (
    id INTEGER PRIMARY KEY,
    commit_hash TEXT NOT NULL,
    repo_id INTEGER NOT NULL,
    file_path TEXT NOT NULL,
    change_type TEXT NOT NULL DEFAULT 'M'
  ) STRICT`);
  for (const fp of filePaths) {
    trailHandle.run(
      `INSERT INTO activity_commit_files (commit_hash, repo_id, file_path) VALUES (?, ?, ?)`,
      [commitSha, repoId, fp]
    );
  }

  attachTrailDbFromHandle(db, trailHandle);

  return {
    db,
    repoName,
    close: () => {
      trailHandle.close();
      closeMain();
      try { fs.unlinkSync(tmpPath); } catch (_) {}
    },
  };
}

describe('readAffectedFilePaths', () => {
  test('3 files in activity_commit_files → 3 file paths', async () => {
    const filePaths = [
      'packages/web-app/src/foo.ts',
      'packages/web-app/src/bar.ts',
      'packages/trail-viewer/src/baz.ts',
    ];
    const { db, repoName, close } = await buildTestDb('sha001', filePaths);

    const result = readAffectedFilePaths({ db, commitSha: 'sha001', repoName, logger: noopLogger });

    expect([...result].sort()).toEqual([...filePaths].sort());

    close();
  }, 30000);

  test('repoName mismatch → no files extracted', async () => {
    const filePaths = ['packages/web-app/src/foo.ts'];
    const { db, close } = await buildTestDb('sha003', filePaths);

    const result = readAffectedFilePaths({
      db,
      commitSha: 'sha003',
      repoName: 'different-repo',
      logger: noopLogger,
    });

    expect(result).toHaveLength(0);

    close();
  }, 30000);
});
