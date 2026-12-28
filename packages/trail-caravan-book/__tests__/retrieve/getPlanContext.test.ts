import * as path from 'path';
import * as os from 'os';
import * as fs from 'fs';
import { BetterSqlite3CaravanDb } from '../../src/db/connection/BetterSqlite3CaravanDb';
import { openCaravanBookDb } from '../../src/db/connection';
import { attachTrailDbFromHandle } from '../../src/db/attach';
import {
  getPlanContext,
  packPlanContext,
  estimateTokens,
  type PlanContextSections,
} from '../../src/retrieve/getPlanContext';

const NOW = '2026-06-01T00:00:00.000Z';

function makeTmpPath() {
  return path.join(os.tmpdir(), `gpc-test-${process.pid}-${Date.now()}.db`);
}

describe('packPlanContext', () => {
  const sections: PlanContextSections = {
    unaddressed_findings: [
      { id: 'f1', severity: 'error', excerpt: 'a'.repeat(50), target: 'x.ts', source: 'finding:f1', trust: 'agent' },
      { id: 'f2', severity: 'warn', excerpt: 'b'.repeat(50), target: 'y.ts', source: 'finding:f2', trust: 'agent' },
    ],
    recurring_bugs: [
      {
        file_path: 'x.ts', count: 3, last_committed_at: NOW, example: 'c'.repeat(50),
        trust: 'primary', sources: ['commit:sha1'],
      },
    ],
    cochange_partners: [{ file_path: 'z.ts', count: 5, trust: 'primary', sources: ['commit:c1'] }],
  };

  test('sufficient budget keeps everything and truncated is empty', () => {
    const result = packPlanContext(sections, 100_000);
    expect(result.unaddressed_findings).toHaveLength(2);
    expect(result.cochange_partners).toHaveLength(1);
    expect(result.truncated).toEqual({});
    expect(result).not.toHaveProperty('decisions');
    expect(result).not.toHaveProperty('constraints');
  });

  test('tight budget keeps high-priority sections and reports dropped counts per section', () => {
    const oneFindingCost = estimateTokens(sections.unaddressed_findings[0]);
    const result = packPlanContext(sections, oneFindingCost);
    expect(result.unaddressed_findings).toHaveLength(1);
    expect(result.truncated['unaddressed_findings']).toBe(1);
    expect(result.truncated['recurring_bugs']).toBe(1);
    expect(result.truncated['cochange_partners']).toBe(1);
  });
});

describe('getPlanContext (integration)', () => {
  async function openSeededDb(extraFiles: ReadonlyArray<readonly [sha: string, path: string, repoId?: number]> = [], withRepos = true) {
    const tmpPath = makeTmpPath();
    const { db, close } = await openCaravanBookDb(tmpPath);

    // Review + finding（未対処）
    db.run(
      `INSERT INTO caravan_reviews
         (source_path, id, source_kind, source_ref, target_kind, title, reviewed_at, recorded_at)
       VALUES ('log.md', 'r1', 'judgment_log', 'test.md', 'code', 'test review', ?, ?)`,
      [NOW, NOW],
    );
    db.run(
      `INSERT INTO caravan_review_findings
         (id, review_id, finding_index, target_file_path, category, severity,
          finding_text, recorded_at)
       VALUES ('rf1', 'r1', 0, 'packages/web-app/src/auth.ts', 'security', 'error',
               'null セッションの検証が無い', ?)`,
      [NOW],
    );

    // 再発バグ
    db.run(
      `INSERT INTO caravan_bug_fixes
         (id, commit_sha, package, category, subject_summary,
          affected_file_paths_json, committed_at, recorded_at, workspace)
       VALUES ('bf1', 'sha1', 'web-app', 'logic', 'auth crash',
               '["packages/web-app/src/auth.ts"]', ?, ?, 'test-repo')`,
      [NOW, NOW],
    );

    // 同じファイルの 2 件目。再発は 2 件以上で成り立つ
    db.run(
      `INSERT INTO caravan_bug_fixes
         (id, commit_sha, package, category, subject_summary,
          affected_file_paths_json, committed_at, recorded_at, workspace)
       VALUES ('bf2', 'sha2', 'web-app', 'logic', 'auth crash again',
               '["packages/web-app/src/auth.ts"]', '2026-05-01T00:00:00.000Z', ?, 'test-repo')`,
      [NOW],
    );

    // 共変更（attach 済み trail）
    const trailHandle = BetterSqlite3CaravanDb.openInCaravan();
    trailHandle.run(`CREATE TABLE activity_commit_files (
      id INTEGER PRIMARY KEY, commit_hash TEXT NOT NULL, repo_id INTEGER NOT NULL,
      file_path TEXT NOT NULL, change_type TEXT NOT NULL DEFAULT 'M'
    ) STRICT`);
    if (withRepos) {
      trailHandle.run(`CREATE TABLE activity_repos (repo_id INTEGER PRIMARY KEY, repo_name TEXT NOT NULL) STRICT`);
      trailHandle.run(`INSERT INTO activity_repos VALUES (1, 'test-repo'), (2, 'other-repo')`);
    }
    const files: Array<readonly [string, string, number?]> = [
      ['c1', 'packages/web-app/src/auth.ts'],
      ['c1', 'packages/web-app/src/login.ts'],
      ['c2', 'packages/web-app/src/auth.ts'],
      ['c2', 'packages/web-app/src/login.ts'],
      ['c2', 'packages/web-app/src/other.ts'],
      ...extraFiles,
    ];
    for (const [sha, fp, repoId = 1] of files) {
      trailHandle.run(`INSERT INTO activity_commit_files (commit_hash, repo_id, file_path) VALUES (?, ?, ?)`, [sha, String(repoId), fp]);
    }
    attachTrailDbFromHandle(db, trailHandle);

    return {
      db,
      close: () => {
        trailHandle.close();
        close();
        try { fs.unlinkSync(tmpPath); } catch (_) {}
      },
    };
  }

  test('collects findings, bugs and cochange for target paths', async () => {
    const { db, close } = await openSeededDb();

    const result = getPlanContext(db, { target_paths: ['packages/web-app/src/auth.ts'] });

    expect(result.unaddressed_findings).toHaveLength(1);
    expect(result.unaddressed_findings[0].severity).toBe('error');
    expect(result.recurring_bugs[0]).toMatchObject({ file_path: 'packages/web-app/src/auth.ts', count: 2 });
    expect(result).not.toHaveProperty('decisions');
    expect(result).not.toHaveProperty('constraints');
    expect(result.cochange_partners[0]).toMatchObject({ file_path: 'packages/web-app/src/login.ts', count: 2 });

    // FR-20: 各セクションの項目に出典がある。集約した項目は構成要素の出典を並べる
    expect(result.unaddressed_findings[0].source).toBe('finding:rf1');
    expect(result.recurring_bugs[0].sources).toEqual(['commit:sha1', 'commit:sha2']);
    expect([...result.cochange_partners[0].sources].sort()).toEqual(['commit:c1', 'commit:c2']);
    expect(result.truncated).toEqual({});

    close();
  }, 30000);

  test('取得時の件数上限（SECTION_CAPS）で落ちた分も truncated に報告される', async () => {
    const { db, close } = await openSeededDb();

    // unaddressed_findings 上限 20 に対し、seed の 1 件と合わせて 22 件にする
    for (let i = 1; i <= 21; i++) {
      db.run(
        `INSERT INTO caravan_review_findings
           (id, review_id, finding_index, target_file_path, category, severity, finding_text, recorded_at)
         VALUES (?, 'r1', ?, 'packages/web-app/src/auth.ts', 'logic', 'warn', 'x', ?)`,
        [`rf-cap${i}`, i, NOW],
      );
    }

    const result = getPlanContext(db, { target_paths: ['packages/web-app/src/auth.ts'], token_budget: 100_000 });
    expect(result.unaddressed_findings).toHaveLength(20);
    expect(result.truncated['unaddressed_findings']).toBe(2); // 全 22 件 − 上限 20

    close();
  }, 30000);

  test('empty target_paths → empty result; unrelated path → empty sections', async () => {
    const { db, close } = await openSeededDb();

    expect(getPlanContext(db, { target_paths: [] }).unaddressed_findings).toHaveLength(0);
    const unrelated = getPlanContext(db, { target_paths: ['packages/nothing/'] });
    expect(unrelated.unaddressed_findings).toHaveLength(0);
    expect(unrelated.recurring_bugs).toHaveLength(0);
    expect(unrelated.cochange_partners).toHaveLength(0);

    close();
  }, 30000);

  test('別のリポジトリの改名を、同じ名前のパスの履歴に当てはめない', async () => {
    const { db, close } = await openSeededDb([
      ['c9', 'packages/{web-app => portal}/src/auth.ts', 2],
      ['sha1', 'packages/web-app/src/auth.ts'],
      ['sha2', 'packages/web-app/src/auth.ts'],
    ]);
    const files = new Set(['packages/portal/src/auth.ts', 'packages/web-app/src/login.ts']);
    const result = getPlanContext(db, { target_paths: ['packages/portal/src/auth.ts'], fileExists: (p) => files.has(p) });
    expect(result.cochange_partners).toEqual([]);
    expect(result.recurring_bugs).toEqual([]);
    close();
  }, 30000);

  test('同じコミットを持つ別のリポジトリだけが改名したとき、不具合をその改名で引かない', async () => {
    const { db, close } = await openSeededDb([
      ['c9', 'packages/{web-app => portal}/src/auth.ts', 2],
      ['sha1', 'packages/web-app/src/auth.ts', 2],
      ['sha2', 'packages/web-app/src/auth.ts', 2],
    ]);
    const result = getPlanContext(db, { target_paths: ['packages/portal/src/auth.ts'] });
    expect(result.recurring_bugs).toEqual([]);
    close();
  }, 30000);

  test('改名前の不具合の照会に失敗しても、直接一致した分を返して申告する', async () => {
    const { db, close } = await openSeededDb([['c9', 'packages/{old => web-app}/src/auth.ts']], false);
    const warn = jest.spyOn(console, 'warn').mockImplementation(() => {});
    try {
      const result = getPlanContext(db, { target_paths: ['packages/web-app/src/auth.ts'] });
      expect(result.recurring_bugs[0]).toMatchObject({ file_path: 'packages/web-app/src/auth.ts', count: 2 });
      expect(result.cochange_partners.length).toBeGreaterThan(0);
      expect(result.incomplete).toEqual([expect.objectContaining({ kind: 'renames_unavailable', sections: ['recurring_bugs'] })]);
    } finally {
      warn.mockRestore();
      close();
    }
  }, 30000);

  test('対象がワークスペースに無ければ、実在を確かめていないことを申告する', async () => {
    const { db, close } = await openSeededDb();
    const result = getPlanContext(db, { target_paths: ['packages/web-app/src/auth.ts'], fileExists: () => false });
    expect(result.cochange_partners).toHaveLength(2);
    expect(result.incomplete).toEqual([expect.objectContaining({ kind: 'existence_unchecked', sections: ['recurring_bugs', 'cochange_partners'] })]);
    close();
  }, 30000);

  test('現存しない共変更は返さず件数を申告し、改名後のファイルへまとめる', async () => {
    const { db, close } = await openSeededDb([
      ['c3', 'packages/web-app/src/{ => session}/login.ts'],
      ['c3', 'packages/web-app/src/auth.ts'],
    ]);
    const files = new Set(['packages/web-app/src/auth.ts', 'packages/web-app/src/session/login.ts']);

    const result = getPlanContext(db, {
      target_paths: ['packages/web-app/src/auth.ts'],
      fileExists: (p) => files.has(p),
    });

    expect(result.cochange_partners).toHaveLength(1);
    expect(result.cochange_partners[0]).toMatchObject({ file_path: 'packages/web-app/src/session/login.ts', count: 3 });
    expect(result.missing_files_excluded).toBe(1); // other.ts
    expect(result.truncated).toEqual({});
    close();
  }, 30000);

  test('フォルダ内で改名したファイルの不具合は、改名の前後を 1 つにまとめる', async () => {
    const { db, close } = await openSeededDb([['c9', 'packages/web-app/src/{auth.ts => session.ts}']]);
    db.run(
      `INSERT INTO caravan_bug_fixes
         (id, commit_sha, package, category, subject_summary,
          affected_file_paths_json, committed_at, recorded_at, workspace)
       VALUES ('bf3', 'sha3', 'web-app', 'logic', 'session crash', '["packages/web-app/src/session.ts"]', ?, ?, 'test-repo')`,
      [NOW, NOW],
    );
    const files = new Set(['packages/web-app', 'packages/web-app/src/session.ts']);
    const result = getPlanContext(db, { target_paths: ['packages/web-app'], fileExists: (p) => files.has(p) });
    expect(result.recurring_bugs.map((b) => [b.file_path, b.count])).toEqual([['packages/web-app/src/session.ts', 3]]);
    close();
  }, 30000);

  test('対象のフォルダの外へ移したファイルを、現存しないファイルに数えない', async () => {
    const { db, close } = await openSeededDb([['c9', 'packages/{web-app => portal}/src/auth.ts']]);
    const files = new Set([
      'packages/web-app', 'packages/portal/src/auth.ts', 'packages/web-app/src/login.ts', 'packages/web-app/src/other.ts',
    ]);
    const result = getPlanContext(db, { target_paths: ['packages/web-app'], fileExists: (p) => files.has(p) });
    expect(result.recurring_bugs).toEqual([]);
    expect(result).not.toHaveProperty('missing_files_excluded');
    close();
  }, 30000);

  test('改名前のパスに付いた不具合と共変更も、現在のパスで引ける', async () => {
    const { db, close } = await openSeededDb([
      ['c9', 'packages/{web-app => portal}/src/auth.ts'],
      ['sha1', 'packages/web-app/src/auth.ts'],
      ['sha2', 'packages/web-app/src/auth.ts'],
    ]);
    const files = new Set(['packages/portal/src/auth.ts', 'packages/web-app/src/login.ts', 'packages/web-app/src/other.ts']);

    const result = getPlanContext(db, {
      target_paths: ['packages/portal/src/auth.ts'],
      fileExists: (p) => files.has(p),
    });

    expect(result.recurring_bugs[0]).toMatchObject({ file_path: 'packages/portal/src/auth.ts', count: 2 });
    expect(result.cochange_partners[0]).toMatchObject({ file_path: 'packages/web-app/src/login.ts', count: 2 });
    close();
  }, 30000);
});
