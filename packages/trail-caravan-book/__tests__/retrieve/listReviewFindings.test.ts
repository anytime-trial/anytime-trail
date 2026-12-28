import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { openCaravanBookDb } from '../../src/db/connection';
import { listReviewFindingsPage } from '../../src/retrieve/listReviewFindings';

const PRESENT = 'packages/trail-db/src/a.ts';
const GONE = 'packages/web-app/src/b.ts';
const REVIEWED = '2026-12-01T00:00:00.000Z';
const ADDRESSED = '2026-12-10T00:00:00.000Z';
const fileExists = (p: string): boolean => p === PRESENT || p === 'packages/trail-activity/src/c.ts';

let tmpDir: string;
let handle: Awaited<ReturnType<typeof openCaravanBookDb>>;

beforeEach(async () => {
  tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'caravan-unaddressed-'));
  handle = await openCaravanBookDb(path.join(tmpDir, 'caravan-book.db'));
  handle.db.run(
    `INSERT INTO caravan_reviews
       (source_path, id, source_kind, source_ref, target_kind, title, reviewed_at, recorded_at)
     VALUES ('log.md', 'r1', 'judgment_log', 'x', 'code', 't', '2026-12-01T00:00:00.000Z', '2026-12-01T00:00:00.000Z')`,
  );
  const rows: Array<[string, string | null, string | null, string | null]> = [
    ['gone', GONE, null, 'anytime-markdown'],
    ['present', PRESENT, null, 'anytime-trail'],
    ['deferred', PRESENT, 'deferred', null],
    ['no-path', null, null, null],
    ['renamed', 'packages/trail-core/src/c.ts', null, null],
  ];
  rows.forEach(([id, file, disposition, repo], i) => {
    handle.db.run(
      `INSERT INTO caravan_review_findings
         (id, review_id, finding_index, target_file_path, disposition, target_repo, severity, finding_text, recorded_at)
       VALUES (?, 'r1', ?, ?, ?, ?, 'warn', 'x', ?)`,
      [id, i, file, disposition, repo, `2026-12-0${i + 1}T00:00:00.000Z`],
    );
  });
  handle.db.run(
    `INSERT INTO caravan_reviews
       (source_path, id, source_kind, source_ref, target_kind, title, reviewer, reviewed_at, recorded_at)
     VALUES ('other.md', 'r2', 'judgment_log', 'y', 'code', 'Same time', 'tester', ?, ?),
            ('new.md', 'r3', 'judgment_log', 'z', 'code', 'Newer', 'tester', ?, ?)`,
    [REVIEWED, REVIEWED, ADDRESSED, ADDRESSED],
  );
  handle.db.run(
    `INSERT INTO caravan_review_findings
       (id, review_id, finding_index, target_file_path, disposition, severity, finding_text,
        recorded_at, addressed_at, addressed_commit_sha)
     VALUES ('dismissed', 'r2', 0, ?, 'dismissed', 'warn', 'x', ?, ?, NULL),
            ('fixed', 'r3', 0, ?, NULL, 'warn', 'x', ?, ?, 'fix-sha')`,
    [GONE, REVIEWED, ADDRESSED, PRESENT, ADDRESSED, ADDRESSED],
  );
});

afterEach(() => {
  handle.close();
  fs.rmSync(tmpDir, { recursive: true, force: true });
});

const ids = (page: { items: Array<{ finding_id: string }> }): string[] => page.items.map((f) => f.finding_id);

describe('listReviewFindingsPage', () => {
  it('現存しないファイルへの指摘を除いて件数を返す。パスの無い指摘と、改名先が在る指摘は残す', () => {
    const page = listReviewFindingsPage({ db: handle.db, fileExists });
    expect(ids(page)).toEqual(['present', 'deferred', 'no-path', 'renamed']);
    expect(page).toMatchObject({ total: 4, missingFilesExcluded: 1 });
  });

  it('除いた後に limit を掛ける', () => {
    const page = listReviewFindingsPage({ db: handle.db, fileExists, limit: 1 });
    expect(ids(page)).toEqual(['present']);
    expect(page.total).toBe(4);
  });

  it('fileExists が無いときと、target_file_path を指定したときは除かない', () => {
    expect(ids(listReviewFindingsPage({ db: handle.db }))).toHaveLength(5);
    const page = listReviewFindingsPage({ db: handle.db, fileExists, target_file_path: GONE });
    expect(ids(page)).toEqual(['gone']);
    expect(page.missingFilesExcluded).toBe(0);
  });

  it('後で対応と決めた指摘と、対処の記録が無い指摘を区別し、絞り込める', () => {
    const page = listReviewFindingsPage({ db: handle.db, fileExists });
    expect(page.items.map((f) => [f.finding_id, f.handling, f.target_repo]).slice(0, 2)).toEqual([
      ['present', 'unrecorded', 'anytime-trail'],
      ['deferred', 'deferred', null],
    ]);
    expect(ids(listReviewFindingsPage({ db: handle.db, handling: 'deferred' }))).toEqual(['deferred']);
    expect(ids(listReviewFindingsPage({ db: handle.db, handling: 'unrecorded' }))).not.toContain('deferred');
  });

  it('既定では未対処だけを記録日時順で返す', () => {
    expect(ids(listReviewFindingsPage({ db: handle.db }))).toEqual(['gone', 'present', 'deferred', 'no-path', 'renamed']);
  });

  it('all はレビュー日時の降順で、同時刻でもレビューごとに指摘をまとめる', () => {
    const page = listReviewFindingsPage({ db: handle.db, status: 'all' });
    expect(ids(page)).toEqual(['fixed', 'gone', 'present', 'deferred', 'no-path', 'renamed', 'dismissed']);
    expect(page.items[0]).toMatchObject({
      review_title: 'Newer', reviewer: 'tester', reviewed_at: ADDRESSED,
      addressed_at: ADDRESSED, addressed_commit_sha: 'fix-sha',
    });
    expect(page.items[1]).toMatchObject({ addressed_at: null, addressed_commit_sha: null });
    expect(page.items.map((item) => item.handling)).toEqual([
      'fixed', 'unrecorded', 'unrecorded', 'deferred', 'unrecorded', 'unrecorded', 'dismissed',
    ]);
  });

  it('all でも handling を指定すると未対処だけに絞る', () => {
    handle.db.run("UPDATE caravan_review_findings SET disposition = 'fixed' WHERE id = 'present'");
    handle.db.run("UPDATE caravan_review_findings SET disposition = 'deferred' WHERE id = 'fixed'");
    expect(ids(listReviewFindingsPage({ db: handle.db, status: 'all', handling: 'deferred' }))).toEqual(['deferred']);
    expect(ids(listReviewFindingsPage({ db: handle.db, status: 'all', handling: 'unrecorded' })))
      .toEqual(['gone', 'present', 'no-path', 'renamed']);
  });

  it('all でも現存しないファイルの指摘を除外してから limit を掛ける', () => {
    const page = listReviewFindingsPage({ db: handle.db, status: 'all', fileExists, limit: 2 });
    expect(ids(page)).toEqual(['fixed', 'present']);
    expect(page).toMatchObject({ total: 5, missingFilesExcluded: 2 });
    const targeted = listReviewFindingsPage({ db: handle.db, status: 'all', fileExists, target_file_path: GONE });
    expect(ids(targeted)).toEqual(['gone', 'dismissed']);
    expect(targeted.missingFilesExcluded).toBe(0);
  });

  it('親レビューのない指摘は親の項目を null にして all の末尾に返す', () => {
    handle.db.pragma('foreign_keys = OFF');
    handle.db.run(
      `INSERT INTO caravan_review_findings
         (id, review_id, finding_index, severity, finding_text, recorded_at)
       VALUES ('orphan', 'missing', 0, 'warn', 'x', ?)`,
      [REVIEWED],
    );
    const page = listReviewFindingsPage({ db: handle.db, status: 'all' });
    expect(page.items).toHaveLength(8);
    expect(page.items.at(-1)).toMatchObject({
      finding_id: 'orphan', review_id: 'missing', review_title: null, reviewer: null, reviewed_at: null,
    });
  });
});
