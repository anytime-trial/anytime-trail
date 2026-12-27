import { execFileSync } from 'node:child_process';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import type { TrailDatabase } from '../TrailDatabase';
import { createTestTrailDatabase } from './support/createTestDb';
import { emptyGraph, rawDb } from './support/releaseGraphFixture';

const graph = emptyGraph('2026-01-01T00:00:00.000Z');

const day = (n: number): string => `2026-01-${String(n).padStart(2, '0')}T00:00:00.000Z`;

function addRelease(db: TrailDatabase, id: number, tag: string, releasedAt: string | null, repoId: number | null): void {
  rawDb(db).run('INSERT INTO activity_releases (release_id, tag, released_at, repo_id) VALUES (?, ?, ?, ?)', [
    id, tag, releasedAt, repoId,
  ]);
}

/** グラフのあるリリースのタグ（current のグラフは、このテストでは作らない）。 */
const graphTags = (db: TrailDatabase): string[] => db.getTrailGraphIds().sort((a, b) => a.localeCompare(b));

describe('リリースグラフの保持件数', () => {
  let db: TrailDatabase;
  beforeEach(async () => {
    db = await createTestTrailDatabase();
    rawDb(db).run("INSERT INTO activity_repos (repo_id, repo_name, created_at) VALUES (101, 'a', ?), (102, 'b', ?)", [day(1), day(1)]);
  });
  afterEach(() => db.close());

  it('リポジトリごとに、リリース日の新しい 5 件だけを残す', () => {
    // release_id の順とリリース日の順をあえて逆にする
    for (let i = 1; i <= 7; i++) addRelease(db, i, `a${i}`, day(20 - i), 101);
    for (let i = 1; i <= 3; i++) addRelease(db, 10 + i, `b${i}`, day(i), 102);
    for (const tag of ['a1', 'a2', 'a3', 'a4', 'a5', 'a6', 'a7', 'b1', 'b2', 'b3']) {
      db.saveReleaseGraph(graph, '/tsconfig.json', tag);
    }

    expect(db.pruneReleaseGraphs()).toBe(2);

    expect(graphTags(db)).toEqual(['a1', 'a2', 'a3', 'a4', 'a5', 'b1', 'b2', 'b3']);
    // リリースの記録そのものは消さない
    expect(db.getReleases()).toHaveLength(10);
    expect(db.pruneReleaseGraphs()).toBe(0);
  });

  it('リリース日の無いものは古いものとして扱う', () => {
    addRelease(db, 1, 'none', null, 101);
    for (let i = 2; i <= 6; i++) addRelease(db, i, `a${i}`, day(i), 101);
    for (const tag of ['none', 'a2', 'a3', 'a4', 'a5', 'a6']) db.saveReleaseGraph(graph, '/tsconfig.json', tag);

    db.pruneReleaseGraphs();

    expect(graphTags(db)).toEqual(['a2', 'a3', 'a4', 'a5', 'a6']);
  });

  it('日時の精度が違っても、時刻の順で新しいものを残す', () => {
    addRelease(db, 1, 'older', '2026-01-01T00:00:00Z', 101);
    addRelease(db, 2, 'newer', '2026-01-01T00:00:00.500Z', 101);
    for (let i = 3; i <= 6; i++) addRelease(db, i, `a${i}`, day(i), 101);
    for (const tag of ['older', 'newer', 'a3', 'a4', 'a5', 'a6']) db.saveReleaseGraph(graph, '/tsconfig.json', tag);

    db.pruneReleaseGraphs();

    expect(graphTags(db)).toEqual(['a3', 'a4', 'a5', 'a6', 'newer']);
  });

  describe('analyzeReleases', () => {
    let gitRoot: string;
    beforeEach(() => {
      gitRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'relgraph'));
      const git = (...args: string[]): void => {
        execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.com', '-c', 'commit.gpgsign=false', ...args], {
          cwd: gitRoot, stdio: 'pipe',
        });
      };
      git('init', '-q');
      fs.writeFileSync(path.join(gitRoot, 'tsconfig.json'), '{}');
      git('add', 'tsconfig.json');
      git('commit', '-q', '-m', 'init');
      for (let i = 1; i <= 7; i++) {
        git('tag', `relgraph-t${i}`);
        addRelease(db, i, `relgraph-t${i}`, day(i), 101);
      }
    });
    afterEach(() => fs.rmSync(gitRoot, { recursive: true, force: true }));

    it('直近 5 件だけを解析し、消した古いグラフを次の実行で作り直さない', async () => {
      db.saveReleaseGraph(graph, '/tsconfig.json', 'relgraph-t1');
      db.saveReleaseGraph(graph, '/tsconfig.json', 'relgraph-t7');
      const analyze = jest.fn(() => graph);

      expect(await db.analyzeReleases(gitRoot, analyze)).toBe(4);
      expect(graphTags(db)).toEqual([3, 4, 5, 6, 7].map((i) => `relgraph-t${i}`));

      expect(await db.analyzeReleases(gitRoot, analyze)).toBe(0);
      expect(analyze).toHaveBeenCalledTimes(4);
    });

    it('同じタグが別のリポジトリの古いリリースにあっても、作っては消すを繰り返さない', async () => {
      // リポジトリ 101 では t1 が古く、102 では唯一のリリース
      addRelease(db, 20, 'relgraph-t1', day(20), 102);
      const analyze = jest.fn(() => graph);

      expect(await db.analyzeReleases(gitRoot, analyze)).toBe(6);
      expect([...db.getReleaseGraphVersions().keys()].sort((a, b) => a - b)).toEqual([3, 4, 5, 6, 7, 20]);

      expect(await db.analyzeReleases(gitRoot, analyze)).toBe(0);
    });

    it('直近のリリースを解析できないときは、残っている古いグラフを消さない', async () => {
      for (let i = 1; i <= 5; i++) db.saveReleaseGraph(graph, '/tsconfig.json', `relgraph-t${i}`);

      await db.analyzeReleases(gitRoot, () => { throw new Error('broken'); });

      expect(graphTags(db)).toHaveLength(5);
    });
  });
});
