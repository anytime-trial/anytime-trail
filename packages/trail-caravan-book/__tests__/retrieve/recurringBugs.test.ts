import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { openCaravanBookDb } from '../../src/db/connection';
import { getPlanContext } from '../../src/retrieve/getPlanContext';
import { isReviewFixSubject } from '../../src/retrieve/recurringFiles';

let tmpDir: string;
let handle: Awaited<ReturnType<typeof openCaravanBookDb>>;
let seq = 0;

function fix(subject: string, files: string[], opts: { daysAgo?: number; pkg?: string; category?: string } = {}): string {
  const id = `bf${seq++}`;
  const at = new Date(Date.now() - (opts.daysAgo ?? 1) * 86_400_000).toISOString();
  handle.db.run(
    `INSERT INTO caravan_bug_fixes
       (id, commit_sha, package, category, subject_summary, affected_file_paths_json, committed_at, recorded_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
    [id, `sha-${id}`, opts.pkg ?? 'trail-db', opts.category ?? 'logic', subject, JSON.stringify(files), at, at],
  );
  return id;
}

beforeEach(async () => {
  tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'caravan-recurring-'));
  handle = await openCaravanBookDb(path.join(tmpDir, 'caravan-book.db'));
});

afterEach(() => {
  handle.close();
  fs.rmSync(tmpDir, { recursive: true, force: true });
});

const A = 'packages/trail-db/src/a.ts';
const B = 'packages/trail-db/src/b.ts';

describe('get_plan_context の recurring_bugs', () => {
  const recurring = (targets: string[], fileExists?: (p: string) => boolean) =>
    getPlanContext(handle.db, { target_paths: targets, token_budget: 100_000, fileExists });
  const files = (targets: string[]) => recurring(targets).recurring_bugs.map((b) => [b.file_path, b.count]);

  it('フォルダを指定すると、繰り返し直したファイルだけを、回数の多い順に返す', () => {
    fix('一', [A, B], { daysAgo: 3 });
    fix('二', [A], { daysAgo: 2 });
    fix('三', [A, B], { daysAgo: 1 });
    fix('四', ['packages/trail-db/src/once.ts']);

    const { recurring_bugs } = recurring(['packages/trail-db']);

    expect(recurring_bugs.map((b) => [b.file_path, b.count, b.example])).toEqual([
      [A, 3, '三'],
      [B, 2, '三'],
    ]);
  });

  it('同じ分類でも、別のファイルを 1 回ずつ直しただけなら返さない', () => {
    fix('一', [A]);
    fix('二', [B]);
    expect(files(['packages/trail-db'])).toEqual([]);
  });

  it('対象と一緒に直した、対象の外のファイルは返さない', () => {
    fix('一', [A, B]);
    fix('二', [A, B]);
    expect(files([A])).toEqual([[A, 2]]);
  });

  it('コミットの scope と分類が違っても、同じファイルなら 1 つにまとめる。前方一致する別パッケージは混ぜない', () => {
    fix('一', [A], { pkg: 'trail' });
    fix('二', [A], { pkg: 'unknown', category: 'spec' });
    fix('三', ['packages/trail-db-extra/src/x.ts']);
    fix('四', ['packages/trail-db-extra/src/x.ts']);
    expect(files(['packages/trail-db/'])).toEqual([[A, 2]]);
  });

  it('レビュー指摘への対処を数えず、除いたコミット数を返す', () => {
    fix('保存が失敗する', [A]);
    fix('相互レビューの指摘を直す', [A, B]);
    fix('マージ前レビューの指摘を直す', [A]);

    const result = recurring(['packages/trail-db']);
    expect(result.recurring_bugs).toEqual([]);
    expect(result.review_fixes_excluded).toBe(2);
  });

  it('レビュー指摘への対処が無ければ、件数を載せない', () => {
    fix('保存が失敗する', [A]);
    expect(recurring([A])).not.toHaveProperty('review_fixes_excluded');
  });

  it('フォルダでは変更履歴・README・manifest・テストを除き、ファイルで指定すれば返す', () => {
    const companions = [
      'packages/trail-db/CHANGELOG.ja.md',
      'packages/trail-db/README.md',
      'packages/trail-db/package.json',
      'packages/trail-db/package.nls.ja.json',
      'packages/trail-db/src/__tests__/helper.ts',
      'packages/trail-db/src/a.test.ts',
    ];
    fix('一', companions);
    fix('二', companions);

    expect(files(['packages/trail-db'])).toEqual([]);
    expect(files(['packages/trail-db', companions[0]])).toEqual([[companions[0], 2]]);
  });

  it('同じパスが 1 コミットに重なって記録されていても 1 回と数える', () => {
    fix('一', [A, A]);
    expect(files([A])).toEqual([]);
  });

  it('現存しないファイルは返さず、件数を申告する', () => {
    fix('一', [A, B]);
    fix('二', [A, B]);
    const result = recurring(['packages/trail-db'], (p) => p === A || p === 'packages/trail-db');
    expect(result.recurring_bugs.map((b) => b.file_path)).toEqual([A]);
    expect(result.missing_files_excluded).toBe(1);
  });

  it('対象がワークスペースに無ければ、activity.db が無くても、実在を確かめていないことを申告する', () => {
    fix('一', [A]);
    const { incomplete } = recurring([A], () => false);
    expect(incomplete).toContainEqual(
      expect.objectContaining({ kind: 'existence_unchecked', sections: ['recurring_bugs', 'cochange_partners'] }),
    );
  });

  it('上限の 20 件で切り、切った件数を truncated に載せる', () => {
    const many = Array.from({ length: 22 }, (_, i) => `packages/trail-db/src/f${i}.ts`);
    fix('一', many);
    fix('二', many);
    const result = recurring(['packages/trail-db']);
    expect(result.recurring_bugs).toHaveLength(20);
    expect(result.truncated['recurring_bugs']).toBe(2);
  });
});

describe('isReviewFixSubject', () => {
  it.each([
    '相互レビューの指摘を直す（退避の案内）',
    '検索バーのレビュー指摘 6 件を直す',
    '解決できない ref を拒否する（K6 独立レビュー）',
    'SonarCloud の信頼性指摘 9 件を直す',
    'レビュー指摘 4 件とログの残留を直す',
    '衝突ゲートのレビュー指摘を反映する',
    'ページング削除のレビュー指摘（二重実行・件数固定）を対処する',
    'preflight のレビュー指摘対応（silent catch 解消）',
    'S2 レビュー指摘 5 件の対処（VLM timeout ほか）',
    '部分書き込み失敗でも marker を記録していた（再レビュー指摘）',
    'address review findings',
  ])('%s はレビュー対処', (subject) => {
    expect(isReviewFixSubject(subject)).toBe(true);
  });

  it.each([
    'anytime-cross-review が不成立のレビューを成功扱いする不具合を直す',
    'レビュー指摘の対象ファイルが落ちる',
    '現存しないファイルへのレビュー指摘を返さない',
    'review comments panel does not scroll',
    '行型の指摘の本文に、つなぎの助詞と読点を残さない',
    '章の先頭のカテゴリを、同じ章のほかの指摘へ付けない',
  ])('%s は機能の不具合', (subject) => {
    expect(isReviewFixSubject(subject)).toBe(false);
  });
});
