import { SyncService } from '../SyncService';
import type { TrailDatabase } from '../TrailDatabase';
import { createTestTrailDatabase } from './support/createTestDb';
import { FakeRemoteStore } from './support/FakeRemoteStore';

type InnerDb = { run(sql: string, params?: unknown[]): void };
const inner = (db: TrailDatabase): InnerDb => (db as unknown as { ensureDb(): InnerDb }).ensureDb();

const TS = '2026-01-01T00:00:00.000Z';

/** repo_id を持つ同期対象の全テーブルへ、指定した repo の行を 1 件ずつ入れる。 */
function seedRepoRows(db: TrailDatabase, repoId: number, name: string): void {
  const run = (sql: string, params: unknown[]): void => inner(db).run(sql, params);
  run('INSERT INTO activity_repos (repo_id, repo_name, created_at) VALUES (?, ?, ?)', [repoId, name, TS]);
  run(
    `INSERT INTO activity_sessions (id, slug, repo_id, version, entrypoint, model, start_time, end_time,
       message_count, file_path, file_size, imported_at)
     VALUES (?, ?, ?, '0', '', '', ?, ?, 0, '', 0, ?)`,
    [`s${repoId}`, `s${repoId}`, repoId, TS, TS, TS],
  );
  run(
    `INSERT INTO activity_session_commits (session_id, repo_id, commit_hash, commit_message, author, committed_at,
       is_ai_assisted, files_changed, lines_added, lines_deleted)
     VALUES (?, ?, ?, 'fix: x', 'Tester', ?, 1, 1, 1, 1)`,
    [`s${repoId}`, repoId, `hash${repoId}`, TS],
  );
  run('INSERT INTO activity_commit_files (repo_id, commit_hash, file_path) VALUES (?, ?, ?)', [repoId, `hash${repoId}`, 'a.ts']);
  run('INSERT INTO activity_releases (release_id, tag, repo_id) VALUES (?, ?, ?)', [repoId, `v${repoId}`, repoId]);
  run(
    'INSERT INTO activity_current_graphs (repo_id, commit_id, graph_json, tsconfig_path, project_root, analyzed_at) VALUES (?, ?, ?, ?, ?, ?)',
    [repoId, 'c', '{"nodes":[],"edges":[],"metadata":{}}', '', '', TS],
  );
  run('INSERT INTO activity_current_code_graphs (repo_id, graph_json, generated_at, updated_at) VALUES (?, ?, ?, ?)', [repoId, '{}', TS, TS]);
  run('INSERT INTO activity_current_code_graph_communities (repo_id, community_id, generated_at, updated_at) VALUES (?, 1, ?, ?)', [repoId, TS, TS]);
}

const repoIds = (rows: readonly unknown[]): (number | null | undefined)[] =>
  rows.map((r) => (r as { repo_id?: number | null }).repo_id).sort((a, b) => Number(a) - Number(b));

describe('SyncService の未解決 repo（repo_name が空）の同期', () => {
  let db: TrailDatabase;
  let store: FakeRemoteStore;

  beforeEach(async () => {
    db = await createTestTrailDatabase();
    store = new FakeRemoteStore();
    seedRepoRows(db, 1, 'repo-a');
    seedRepoRows(db, 39, '');
  });
  afterEach(() => db.close());

  it('リモートの sentinel (repo_id=0) と衝突せず、全テーブルの repo_id を 0 に読み替える', async () => {
    const result = await new SyncService(db, store).sync();

    expect(result.errors).toBe(0);
    expect([...store.repos]).toEqual([[0, ''], [1, 'repo-a']]);
    expect(repoIds(store.sessionRows)).toEqual([0, 1]);
    expect(repoIds(store.commitRows)).toEqual([0, 1]);
    expect(repoIds(store.commitFileRows)).toEqual([0, 1]);
    expect(repoIds(store.releaseRows)).toEqual([0, 1]);
    expect([...store.currentGraphRepoIds].sort((a, b) => a - b)).toEqual([0, 1]);
    expect(repoIds(store.codeGraphRows)).toEqual([0, 1]);
    expect(repoIds(store.codeGraphCommunityRows)).toEqual([0, 1]);
  });

  it('sentinel を改名し repo_id=39 を空名で送ったリモート（手作業の回避策の後）にも同期できる', async () => {
    store.repos = new Map([[0, '(unresolved)'], [39, '']]);

    const result = await new SyncService(db, store).sync();

    expect(result.errors).toBe(0);
    expect(repoIds(store.sessionRows)).toEqual([0, 1]);
  });

  it('repo_id が null のセッションは null のまま送る', async () => {
    inner(db).run("UPDATE activity_sessions SET repo_id = NULL WHERE id = 's1'");

    await new SyncService(db, store).sync();

    expect(store.sessionRows.find((s) => s.id === 's1')?.repo_id).toBeNull();
  });
});
