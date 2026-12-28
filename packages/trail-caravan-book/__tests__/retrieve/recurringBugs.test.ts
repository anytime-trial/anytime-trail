import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { openCaravanBookDb } from '../../src/db/connection';
import { isReviewFixSubject, listRecurringBugsPage } from '../../src/retrieve/listRecurringBugs';

let tmpDir: string;
let handle: Awaited<ReturnType<typeof openCaravanBookDb>>;
let seq = 0;

function fix(subject: string, files: string[], opts: { daysAgo?: number; pkg?: string } = {}): string {
  const id = `bf${seq++}`;
  const at = new Date(Date.now() - (opts.daysAgo ?? 1) * 86_400_000).toISOString();
  handle.db.run(
    `INSERT INTO caravan_bug_fixes
       (id, commit_sha, package, category, subject_summary, affected_file_paths_json, committed_at, recorded_at)
     VALUES (?, ?, ?, 'logic', ?, ?, ?, ?)`,
    [id, `sha-${id}`, opts.pkg ?? 'trail-db', subject, JSON.stringify(files), at, at],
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

describe('listRecurringBugsPage', () => {
  it('package では、同じファイルを繰り返し直した修正だけを、回数の多い順に返す', () => {
    fix('一', [A, B], { daysAgo: 3 });
    fix('二', [A], { daysAgo: 2 });
    fix('三', [A, B], { daysAgo: 1 });
    fix('四', ['packages/trail-db/src/once.ts']);

    const { items, total } = listRecurringBugsPage({ db: handle.db, package: 'trail-db' });

    expect(items.map((g) => [g.grouping, g.grouping_value, g.bug_count])).toEqual([
      ['file_path', A, 3],
      ['file_path', B, 2],
    ]);
    expect(items[0].bugs.map((b) => b.subject)).toEqual(['三', '二', '一']);
    expect(total).toBe(2);
  });

  it('別のファイルを 1 回ずつ直しただけなら返さない', () => {
    fix('一', [A]);
    fix('二', [B]);
    expect(listRecurringBugsPage({ db: handle.db, package: 'trail-db' }).items).toEqual([]);
  });

  it('コミットの scope がフォルダ名と違っても、パスで拾う。名前が前方一致する別パッケージは混ぜない', () => {
    fix('一', [A], { pkg: 'trail' });
    fix('二', [A], { pkg: 'unknown' });
    fix('三', ['packages/trail-db-extra/src/x.ts']);
    fix('四', ['packages/trail-db-extra/src/x.ts']);
    expect(listRecurringBugsPage({ db: handle.db, package: 'trail-db' }).items.map((g) => g.grouping_value)).toEqual([A]);
  });

  it('レビュー指摘への対処を数えず、除いたコミット数を返す', () => {
    fix('保存が失敗する', [A]);
    fix('相互レビューの指摘を直す', [A, B]);
    fix('マージ前レビューの指摘を直す', [A]);

    expect(listRecurringBugsPage({ db: handle.db, package: 'trail-db' })).toEqual({
      items: [],
      total: 0,
      reviewFixesExcluded: 2,
    });
  });

  it('package では変更履歴・README・manifest・テストを除き、file_path で指定すれば返す', () => {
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

    expect(listRecurringBugsPage({ db: handle.db, package: 'trail-db' }).items).toEqual([]);
    expect(listRecurringBugsPage({ db: handle.db, file_path: companions[0] }).items).toHaveLength(1);
  });

  it('同じパスが 1 コミットに重なって記録されていても 1 回と数える', () => {
    fix('一', [A, A]);
    expect(listRecurringBugsPage({ db: handle.db, file_path: A }).items).toEqual([]);
  });

  it('期間の外の修正を数えない', () => {
    fix('一', [A], { daysAgo: 100 });
    fix('二', [A]);
    expect(listRecurringBugsPage({ db: handle.db, file_path: A }).items).toEqual([]);
    expect(listRecurringBugsPage({ db: handle.db, file_path: A, windowDays: 120 }).items).toHaveLength(1);
  });

  it('limit でまとまりを切り、total は切る前の数を返す', () => {
    fix('一', [A, B]);
    fix('二', [A, B]);
    const page = listRecurringBugsPage({ db: handle.db, package: 'trail-db', limit: 1 });
    expect(page.items).toHaveLength(1);
    expect(page.total).toBe(2);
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
