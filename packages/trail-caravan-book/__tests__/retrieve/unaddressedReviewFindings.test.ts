import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { openCaravanBookDb } from '../../src/db/connection';
import { listUnaddressedReviewFindingsPage } from '../../src/retrieve/listUnaddressedReviewFindings';

const PRESENT = 'packages/trail-db/src/a.ts';
const GONE = 'packages/web-app/src/b.ts';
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
});

afterEach(() => {
  handle.close();
  fs.rmSync(tmpDir, { recursive: true, force: true });
});

const ids = (page: { items: Array<{ finding_id: string }> }): string[] => page.items.map((f) => f.finding_id);

describe('listUnaddressedReviewFindingsPage', () => {
  it('現存しないファイルへの指摘を除いて件数を返す。パスの無い指摘と、改名先が在る指摘は残す', () => {
    const page = listUnaddressedReviewFindingsPage({ db: handle.db, fileExists });
    expect(ids(page)).toEqual(['present', 'deferred', 'no-path', 'renamed']);
    expect(page).toMatchObject({ total: 4, missingFilesExcluded: 1 });
  });

  it('除いた後に limit を掛ける', () => {
    const page = listUnaddressedReviewFindingsPage({ db: handle.db, fileExists, limit: 1 });
    expect(ids(page)).toEqual(['present']);
    expect(page.total).toBe(4);
  });

  it('fileExists が無いときと、target_file_path を指定したときは除かない', () => {
    expect(ids(listUnaddressedReviewFindingsPage({ db: handle.db }))).toHaveLength(5);
    const page = listUnaddressedReviewFindingsPage({ db: handle.db, fileExists, target_file_path: GONE });
    expect(ids(page)).toEqual(['gone']);
    expect(page.missingFilesExcluded).toBe(0);
  });

  it('後で対応と決めた指摘と、対処の記録が無い指摘を区別し、絞り込める', () => {
    const page = listUnaddressedReviewFindingsPage({ db: handle.db, fileExists });
    expect(page.items.map((f) => [f.finding_id, f.handling, f.target_repo]).slice(0, 2)).toEqual([
      ['present', 'unrecorded', 'anytime-trail'],
      ['deferred', 'deferred', null],
    ]);
    expect(ids(listUnaddressedReviewFindingsPage({ db: handle.db, handling: 'deferred' }))).toEqual(['deferred']);
    expect(ids(listUnaddressedReviewFindingsPage({ db: handle.db, handling: 'unrecorded' }))).not.toContain('deferred');
  });
});
