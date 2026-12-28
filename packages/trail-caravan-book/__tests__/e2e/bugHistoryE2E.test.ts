/**
 * E2E tests for trail-caravan-book Phase 2.5: runBugHistoryIncremental.
 *
 * These tests spin up:
 *   - A sql.js trail DB (exported to temp file) with 10 synthetic commits
 *     (6 fix, 4 feat) and activity_commit_files entries
 *   - An in-memory sql.js trail-caravan-book DB with all migrations applied
 *   - The full runBugHistoryIncremental pipeline (real git-blame skipped gracefully)
 *
 * Note: runBugHistoryIncremental has no ollama parameter — it never calls the
 * LLM. This is verified structurally by the function signature.
 *
 * Timing requirement: full pipeline < 5000 ms (synthetic data).
 */

import * as fs from 'fs';
import { BetterSqlite3CaravanDb } from '../../src/db/connection/BetterSqlite3CaravanDb';
import * as os from 'os';
import * as path from 'path';
// sql.js removed
import { attachTrailDbReadOnly } from '../../src/db/attach';
import { runBugHistoryIncremental } from '../../src/pipeline/runBugHistoryIncremental';
import type { CaravanBookDb } from '../../src/db/connection';

// ── Constants ─────────────────────────────────────────────────────────────────

const TS_GLOB_MS    = '[0-9][0-9][0-9][0-9]-[0-1][0-9]-[0-3][0-9]T[0-2][0-9]:[0-5][0-9]:[0-5][0-9].[0-9][0-9][0-9]Z';
const TS_GLOB_NO_MS = '[0-9][0-9][0-9][0-9]-[0-1][0-9]-[0-3][0-9]T[0-2][0-9]:[0-5][0-9]:[0-5][0-9]Z';

// Shared between both regression fix commits (drift prep)
const SHARED_FILE = 'packages/web-app/src/shared/utils.ts';

// ── Fixtures ──────────────────────────────────────────────────────────────────

interface CommitSeed {
  commitHash: string;
  commitMessage: string;
  committedAt: string;
  sessionId: string;
  filePaths: string[];
}

/**
 * 10 commits: 6 fix (regression×2, spec×2, logic×1, typo×1), 4 feat.
 * The two regression fixes share SHARED_FILE (drift prep).
 */
const COMMITS: CommitSeed[] = [
  {
    commitHash: 'reg001aaaaaaaaaaaa',
    commitMessage: 'fix(web-app/regression): revert incorrect null check in utils',
    committedAt: '2026-03-01T10:00:00.000Z',
    sessionId: 'sess-bug-e2e-1',
    filePaths: [SHARED_FILE, 'packages/web-app/src/components/Header.tsx'],
  },
  {
    commitHash: 'reg002aaaaaaaaaaaa',
    commitMessage: 'fix(web-app/regression): prevent double-render on auth callback',
    committedAt: '2026-03-02T10:00:00.000Z',
    sessionId: 'sess-bug-e2e-1',
    filePaths: [SHARED_FILE, 'packages/web-app/src/pages/index.tsx'],
  },
  {
    commitHash: 'spec001aaaaaaaaaaa',
    commitMessage: 'fix(web-app/spec): align modal title with design spec',
    committedAt: '2026-03-03T10:00:00.000Z',
    sessionId: 'sess-bug-e2e-2',
    filePaths: ['packages/web-app/src/components/Modal.tsx'],
  },
  {
    commitHash: 'spec002aaaaaaaaaaa',
    commitMessage: 'fix(web-app/spec): validate required fields per API spec',
    committedAt: '2026-03-04T10:00:00.000Z',
    sessionId: 'sess-bug-e2e-2',
    filePaths: [
      'packages/web-app/src/api/validators.ts',
      'packages/web-app/src/api/handlers.ts',
    ],
  },
  {
    commitHash: 'log001aaaaaaaaaaaa',
    commitMessage: 'fix(trail-viewer/logic): correct token count aggregation in summary',
    committedAt: '2026-03-05T10:00:00.000Z',
    sessionId: 'sess-bug-e2e-3',
    filePaths: ['packages/trail-viewer/src/analytics/tokenSummary.ts'],
  },
  {
    commitHash: 'typo001aaaaaaaaaaa',
    commitMessage: 'fix(typo): correct misspelling in README',
    committedAt: '2026-03-06T10:00:00.000Z',
    sessionId: 'sess-bug-e2e-3',
    filePaths: ['README.md'],
  },
  // feat commits — must be ignored by the pipeline
  {
    commitHash: 'feat001aaaaaaaaaaa',
    commitMessage: 'feat(web-app): add user dashboard',
    committedAt: '2026-03-07T10:00:00.000Z',
    sessionId: 'sess-bug-e2e-4',
    filePaths: ['packages/web-app/src/pages/dashboard.tsx'],
  },
  {
    commitHash: 'feat002aaaaaaaaaaa',
    commitMessage: 'feat(trail-viewer): add export feature',
    committedAt: '2026-03-08T10:00:00.000Z',
    sessionId: 'sess-bug-e2e-4',
    filePaths: ['packages/trail-viewer/src/export.ts'],
  },
  {
    commitHash: 'feat003aaaaaaaaaaa',
    commitMessage: 'feat(trail-caravan-book): implement embeddings',
    committedAt: '2026-03-09T10:00:00.000Z',
    sessionId: 'sess-bug-e2e-5',
    filePaths: ['packages/trail-caravan-book/src/embeddings.ts'],
  },
  {
    commitHash: 'feat004aaaaaaaaaaa',
    commitMessage: 'feat: initial setup',
    committedAt: '2026-03-10T10:00:00.000Z',
    sessionId: 'sess-bug-e2e-5',
    filePaths: ['packages/trail-caravan-book/src/index.ts'],
  },
];

// ── Helpers ───────────────────────────────────────────────────────────────────

/**
 * Creates a synthetic trail DB with:
 *   - sessions table (FK target for activity_session_commits)
 *   - activity_session_commits table (queried by runBugHistoryIncremental)
 *   - activity_commit_files table (queried by readAffectedFilePaths)
 */
function makeTrailDb(repoName: string, commits: CommitSeed[]): BetterSqlite3CaravanDb {
  const db = BetterSqlite3CaravanDb.openInCaravan();
  db.run('PRAGMA foreign_keys = ON');

  // Phase H-4: trail.activity_sessions / activity_session_commits / activity_commit_files から repo_name 列を撤去した。repo 帰属は
  // repo_id で表現し、消費側 (runBugHistoryIncremental / readAffectedFilePaths) は trail.activity_repos を JOIN する。
  db.run(`CREATE TABLE activity_repos (
    repo_id INTEGER PRIMARY KEY,
    repo_name TEXT NOT NULL UNIQUE,
    created_at TEXT NOT NULL
  ) STRICT`);
  db.run(
    `INSERT INTO activity_repos (repo_name, created_at) VALUES (?, '2026-01-01T00:00:00.000Z')`,
    [repoName]
  );
  const repoIdRow = db.exec('SELECT repo_id FROM activity_repos WHERE repo_name = ?', [repoName]);
  const repoId = Number(repoIdRow[0]?.values?.[0]?.[0] ?? 0);

  db.run(`CREATE TABLE activity_sessions (
    id TEXT PRIMARY KEY,
    slug TEXT NOT NULL DEFAULT '',
    repo_id INTEGER REFERENCES activity_repos(repo_id) ON DELETE CASCADE,
    version TEXT NOT NULL DEFAULT '',
    entrypoint TEXT NOT NULL DEFAULT '',
    model TEXT NOT NULL DEFAULT '',
    start_time TEXT CHECK (start_time IS NULL OR start_time = '' OR
      start_time GLOB '${TS_GLOB_MS}' OR start_time GLOB '${TS_GLOB_NO_MS}'),
    end_time TEXT CHECK (end_time IS NULL OR end_time = '' OR
      end_time GLOB '${TS_GLOB_MS}' OR end_time GLOB '${TS_GLOB_NO_MS}'),
    message_count INTEGER NOT NULL DEFAULT 0,
    file_path TEXT NOT NULL DEFAULT '',
    file_size INTEGER NOT NULL DEFAULT 0,
    imported_at TEXT CHECK (imported_at IS NULL OR imported_at = '' OR
      imported_at GLOB '${TS_GLOB_MS}' OR imported_at GLOB '${TS_GLOB_NO_MS}'),
    peak_context_tokens INTEGER
  ) STRICT`);

  db.run(`CREATE TABLE activity_session_commits (
    session_id TEXT NOT NULL REFERENCES activity_sessions(id) ON DELETE CASCADE,
    commit_hash TEXT NOT NULL,
    commit_message TEXT NOT NULL DEFAULT '',
    author TEXT NOT NULL DEFAULT '',
    committed_at TEXT CHECK (committed_at IS NULL OR committed_at = '' OR
      committed_at GLOB '${TS_GLOB_MS}' OR committed_at GLOB '${TS_GLOB_NO_MS}'),
    is_ai_assisted INTEGER NOT NULL DEFAULT 0 CHECK (is_ai_assisted IN (0, 1)),
    files_changed INTEGER NOT NULL DEFAULT 0,
    lines_added INTEGER NOT NULL DEFAULT 0,
    lines_deleted INTEGER NOT NULL DEFAULT 0,
    repo_id INTEGER NOT NULL DEFAULT 0,
    PRIMARY KEY (session_id, repo_id, commit_hash)
  ) STRICT`);

  db.run(`CREATE TABLE activity_commit_files (
    commit_hash TEXT NOT NULL,
    repo_id INTEGER NOT NULL DEFAULT 0,
    file_path TEXT NOT NULL,
    change_type TEXT NOT NULL DEFAULT 'M',
    PRIMARY KEY (repo_id, commit_hash, file_path)
  ) STRICT`);

  // Insert unique sessions
  const sessionIds = [...new Set(commits.map((c) => c.sessionId))];
  for (const sid of sessionIds) {
    db.run(`INSERT INTO activity_sessions (id, repo_id) VALUES (?, ?)`, [sid, repoId]);
  }

  for (const commit of commits) {
    db.run(
      `INSERT INTO activity_session_commits
         (session_id, commit_hash, commit_message, committed_at, repo_id)
       VALUES (?, ?, ?, ?, ?)`,
      [commit.sessionId, commit.commitHash, commit.commitMessage, commit.committedAt, repoId]
    );
    for (const fp of commit.filePaths) {
      db.run(
        `INSERT INTO activity_commit_files (commit_hash, repo_id, file_path) VALUES (?, ?, ?)`,
        [commit.commitHash, repoId, fp]
      );
    }
  }

  return db;
}

/** Opens an in-memory trail-caravan-book DB with all migrations applied. */
async function makeCaravanDb(): Promise<CaravanBookDb> {
  const rawDb = BetterSqlite3CaravanDb.openInCaravan();
  rawDb.run('PRAGMA foreign_keys = ON');

  const { runMigrations } = await import('../../src/db/migrations/runner');
  runMigrations(rawDb);

  return {
    db: rawDb,
    save(): void {},
    close(): void {
      rawDb.close();
    },
  };
}

/** Exports a BetterSqlite3 Database to a temp file and returns the file path. */
function exportToTempFile(db: BetterSqlite3CaravanDb, tmpDir: string, filename: string): string {
  const data = db.serialize();
  const filePath = path.join(tmpDir, filename);
  fs.writeFileSync(filePath, data);
  return filePath;
}

/** commit_sha → affected files (sorted), as stored in caravan_bug_fixes. */
function readAffectedByCommit(memDb: CaravanBookDb): Record<string, string[]> {
  const rows = memDb.db.exec(`SELECT commit_sha, affected_file_paths_json FROM caravan_bug_fixes`);
  return Object.fromEntries(
    (rows[0]?.values ?? []).map(([sha, json]) => [
      String(sha),
      (JSON.parse(String(json)) as string[]).sort(),
    ])
  );
}

/** The same shape, derived from the fix commits of the fixture. */
function expectedAffectedByCommit(): Record<string, string[]> {
  return Object.fromEntries(
    COMMITS.filter((c) => c.commitMessage.startsWith('fix')).map((c) => [
      c.commitHash,
      [...c.filePaths].sort(),
    ])
  );
}

// ── Test Suite ────────────────────────────────────────────────────────────────

describe('E2E Phase 2.5: runBugHistoryIncremental', () => {
  let tmpDir: string;

  beforeAll(() => {
    tmpDir = fs.mkdtempSync(
      path.join(os.tmpdir(), `memory-bug-e2e-${process.pid}-`)
    );
  });

  afterAll(() => {
    try {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    } catch (_) {
      // best effort cleanup
    }
  });

  // ── BP1: full pipeline run ─────────────────────────────────────────────────
  /**
   * Scenario BP1 – Full pipeline with synthetic trail DB exported to temp file.
   *
   * Verifies:
   *   - status='success', bugs_inserted=6, items_processed=6
   *   - caravan_bug_fixes has 6 rows
   *   - affected_file_paths_json of each row holds the files of its commit
   *   - feat commits do not produce caravan_bug_fixes rows
   *   - duration_ms < 5000
   *
   * inferIntroducedBy fails gracefully because tmpDir has no real git history.
   */
  test(
    'BP1: 6 fix commits → bugs_inserted=6, affected files recorded, duration<5s',
    async () => {
      const repoName = 'e2e-bug-repo';

      const trailDb = makeTrailDb(repoName, COMMITS);
      const trailDbPath = exportToTempFile(trailDb, tmpDir, 'bug-e2e-bp1.db');
      trailDb.close();

      const memDb = await makeCaravanDb();
      await attachTrailDbReadOnly(memDb.db, trailDbPath);

      try {
        const result = await runBugHistoryIncremental({
          db: memDb.db,
          repoName,
          repoRoot: tmpDir, // no real git — inferIntroducedBy fails gracefully
          logger: { info: () => {}, error: () => {} },
        });

        expect(result.status).toBe('success');
        expect(result.bugs_inserted).toBe(6);
        expect(result.items_processed).toBe(6);
        expect(result.duration_ms).toBeLessThan(5000);

        // caravan_bug_fixes: one row per fix commit, each holding its affected files
        // (feat commits must NOT appear)
        expect(readAffectedByCommit(memDb)).toEqual(expectedAffectedByCommit());

      } finally {
        // better-sqlite3: trailHandle 不要
        memDb.close();
      }
    },
    10000
  );

  // ── BP2: idempotent second run ─────────────────────────────────────────────
  /**
   * Scenario BP2 – A second run after BP1 must be a no-op.
   *
   * Verifies:
   *   - Second run: status='success', bugs_inserted=0, items_processed=0
   *   - caravan_bug_fixes rows unchanged after second run
   */
  test(
    'BP2: second run is idempotent — bugs_inserted=0, counts unchanged',
    async () => {
      const repoName = 'e2e-bug-idempotent';

      const trailDb = makeTrailDb(repoName, COMMITS);
      const trailDbPath = exportToTempFile(trailDb, tmpDir, 'bug-e2e-bp2.db');
      trailDb.close();

      const memDb = await makeCaravanDb();
      await attachTrailDbReadOnly(memDb.db, trailDbPath);

      try {
        const r1 = await runBugHistoryIncremental({
          db: memDb.db,
          repoName,
          repoRoot: tmpDir,
          logger: { info: () => {}, error: () => {} },
        });
        expect(r1.bugs_inserted).toBe(6);
        const before = memDb.db.exec(`SELECT * FROM caravan_bug_fixes ORDER BY commit_sha`);

        // second run
        const r2 = await runBugHistoryIncremental({
          db: memDb.db,
          repoName,
          repoRoot: tmpDir,
          logger: { info: () => {}, error: () => {} },
        });
        expect(r2.status).toBe('success');
        expect(r2.bugs_inserted).toBe(0);
        expect(r2.items_processed).toBe(0);

        // rows unchanged
        const after = memDb.db.exec(`SELECT * FROM caravan_bug_fixes ORDER BY commit_sha`);
        expect(after[0]?.values).toHaveLength(6);
        expect(after).toEqual(before);
      } finally {
        // better-sqlite3: trailHandle 不要
        memDb.close();
      }
    },
    15000
  );

  // ── BP2b: resume position comes from caravan_bug_fixes ─────────────────────
  /**
   * Scenario BP2b – 再開位置は、取り込み済みの caravan_bug_fixes の committed_at の最大値から求める。
   * 専用の進捗の表（caravan_pipeline_state）には依存しない。
   *
   * Verifies:
   *   - 進捗の表が無くても、2 回目は 0 件（先頭から読み直さない）
   *   - 取り込み済みより新しい fix コミットだけを取り込む
   */
  test(
    'BP2b: resumes from the newest ingested bug fix without a pipeline state table',
    async () => {
      const repoName = 'e2e-bug-resume';
      const older = COMMITS.filter((c) => c.committedAt < '2026-03-06T00:00:00.000Z');
      expect(older.length).toBeGreaterThan(0);
      expect(older.length).toBeLessThan(COMMITS.length);

      const memDb = await makeCaravanDb();
      memDb.db.run('DROP TABLE IF EXISTS caravan_pipeline_state');
      const run = async (commits: typeof COMMITS, file: string) => {
        const trailDb = makeTrailDb(repoName, commits);
        const trailDbPath = exportToTempFile(trailDb, tmpDir, file);
        trailDb.close();
        await attachTrailDbReadOnly(memDb.db, trailDbPath);
        try {
          return await runBugHistoryIncremental({
            db: memDb.db,
            repoName,
            repoRoot: tmpDir,
            logger: { info: () => {}, error: () => {} },
          });
        } finally {
          memDb.db.run('DETACH DATABASE trail');
        }
      };

      try {
        const olderFixes = older.filter((c) => c.commitMessage.startsWith('fix')).length;
        const allFixes = COMMITS.filter((c) => c.commitMessage.startsWith('fix')).length;
        const r1 = await run(older, 'bug-e2e-bp2b-1.db');
        expect(r1.bugs_inserted).toBe(olderFixes);

        // 同じ入力なら 0 件（進捗の表が無くても先頭から読み直さない）
        const r2 = await run(older, 'bug-e2e-bp2b-2.db');
        expect(r2.items_processed).toBe(0);

        // 新しい fix コミットが増えたら、その分だけ取り込む
        const r3 = await run(COMMITS, 'bug-e2e-bp2b-3.db');
        expect(r3.status).toBe('success');
        expect(r3.bugs_inserted).toBe(allFixes - olderFixes);
        expect(readAffectedByCommit(memDb)).toEqual(expectedAffectedByCommit());
      } finally {
        memDb.close();
      }
    },
    15000
  );

  // ── BP2c: same timestamp, partially ingested ───────────────────────────────
  /**
   * Scenario BP2c – 同じ日時の fix コミットの途中で止まっても、残りを取りこぼさない。
   * 再開位置の日時を含めて読み、取り込み済みのコミットは SHA で除く。
   */
  test(
    'BP2c: a fix commit sharing the newest ingested timestamp is still ingested',
    async () => {
      const repoName = 'e2e-bug-same-ts';
      const at = '2026-04-01T10:00:00.000Z';
      const twins: typeof COMMITS = [
        { commitHash: 'twin001aaaaaaaaaaa', commitMessage: 'fix(web-app/logic): first twin', committedAt: at, sessionId: 's', filePaths: ['a.ts'] },
        { commitHash: 'twin002aaaaaaaaaaa', commitMessage: 'fix(web-app/logic): second twin', committedAt: at, sessionId: 's', filePaths: ['b.ts'] },
      ];
      const memDb = await makeCaravanDb();
      const run = async (repo: string, commits: typeof COMMITS, file: string) => {
        const trailDb = makeTrailDb(repo, commits);
        const trailDbPath = exportToTempFile(trailDb, tmpDir, file);
        trailDb.close();
        await attachTrailDbReadOnly(memDb.db, trailDbPath);
        try {
          return await runBugHistoryIncremental({ db: memDb.db, repoName: repo, repoRoot: tmpDir, logger: { info: () => {}, error: () => {} } });
        } finally {
          memDb.db.run('DETACH DATABASE trail');
        }
      };
      try {
        expect((await run(repoName, [twins[0]], 'bug-e2e-bp2c-1.db')).bugs_inserted).toBe(1);
        // 2 件目は 1 件目と同じ日時。日時の比較だけで読むと、ここで落ちる
        expect((await run(repoName, twins, 'bug-e2e-bp2c-2.db')).bugs_inserted).toBe(1);
        expect((await run(repoName, twins, 'bug-e2e-bp2c-3.db')).items_processed).toBe(0);
        const shas = memDb.db.exec('SELECT commit_sha FROM caravan_bug_fixes ORDER BY commit_sha');
        expect(shas[0]?.values).toEqual([['twin001aaaaaaaaaaa'], ['twin002aaaaaaaaaaa']]);

        // 同じコミットを持つ別のリポジトリ（フォークなど）を交互に取り込んでも、読み直しを繰り返さない
        expect((await run('e2e-bug-same-ts-fork', twins, 'bug-e2e-bp2c-4.db')).items_processed).toBe(0);
        expect((await run(repoName, twins, 'bug-e2e-bp2c-5.db')).items_processed).toBe(0);
        const owners = memDb.db.exec('SELECT DISTINCT workspace FROM caravan_bug_fixes');
        expect(owners[0]?.values).toEqual([[repoName]]);
      } finally {
        memDb.close();
      }
    },
    20000
  );

  // ── BP3: acceptance — regression bugs and shared file ─────────────────────
  /**
   * Scenario BP3 – §acceptance: web-app regression bug fixes exist.
   *
   * Since searchCaravanBook requires Ollama embeddings (not available here),
   * we verify directly in the DB:
   *   - 2 caravan_bug_fixes rows with category='regression' and package='web-app'
   *   - Both regression fixes list the shared file (SHARED_FILE) in affected_file_paths_json
   */
  test(
    'BP3: acceptance — web-app regression bug fixes exist and share a file path',
    async () => {
      const repoName = 'e2e-bug-accept';

      const trailDb = makeTrailDb(repoName, COMMITS);
      const trailDbPath = exportToTempFile(trailDb, tmpDir, 'bug-e2e-bp3.db');
      trailDb.close();

      const memDb = await makeCaravanDb();
      await attachTrailDbReadOnly(memDb.db, trailDbPath);

      try {
        await runBugHistoryIncremental({
          db: memDb.db,
          repoName,
          repoRoot: tmpDir,
          logger: { info: () => {}, error: () => {} },
        });

        // 2 regression bug fixes for web-app
        const regressionRows = memDb.db.exec(
          `SELECT commit_sha FROM caravan_bug_fixes
           WHERE category = 'regression' AND package = 'web-app'
           ORDER BY commit_sha`
        );
        expect(regressionRows[0]?.values).toEqual([['reg001aaaaaaaaaaaa'], ['reg002aaaaaaaaaaaa']]);

        // Shared file is listed by both regression fixes
        const sharedFileRows = memDb.db.exec(
          `SELECT bf.commit_sha FROM caravan_bug_fixes bf, json_each(bf.affected_file_paths_json) p
           WHERE p.value = ?
           ORDER BY bf.commit_sha`,
          [SHARED_FILE]
        );
        expect(sharedFileRows[0]?.values).toEqual([['reg001aaaaaaaaaaaa'], ['reg002aaaaaaaaaaaa']]);
      } finally {
        // better-sqlite3: trailHandle 不要
        memDb.close();
      }
    },
    10000
  );
});
