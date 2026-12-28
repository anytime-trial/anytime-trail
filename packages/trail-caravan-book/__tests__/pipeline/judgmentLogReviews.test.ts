import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';

import { openCaravanBookDb, type CaravanBookDb } from '../../src/db/connection';
import { rebuildContentlessFtsIndexes } from '../../src/maintenance/rebuildContentlessFts';
import { runJudgmentLogIncremental } from '../../src/pipeline/runJudgmentLogIncremental';
import { listUnaddressedReviewFindings } from '../../src/retrieve/listUnaddressedReviewFindings';

// log.md のレビュー指摘を DB へ入れる（spec 31.trail/24 §8、受け入れ基準 §8.5）

const S = '11111111-1111-4111-8111-111111111111';
const SHA = 'abcdef1234567890abcdef1234567890abcdef12';
const noop = { info: () => {}, error: () => {} };

const BASE = [
  '## 2026-12-28 01:00 レビュー記録', '', `セッション ID: ${S}（時刻は UTC）`, '',
  '- 指摘: #1 null 参照（warn、logic、`packages/a/src/foo.ts:12`、合意: Codex が挙げ、Claude が confirm）',
  '  - 問題: 落ちる',
  '- 指摘: #2 関数分割（warn、design、`packages/a/src/bar.ts:4`、係争: 1 か所）',
  '- 指摘: #3 命名（info、naming、`packages/a/src/baz.ts`、未検証: Claude）', '',
].join('\n');
const block = (...items: string[]): string =>
  ['', '## 2026-12-28 02:00 判断ログ', '', `セッション ID: ${S}（時刻は UTC）`, '', ...items, ''].join('\n');

let dir: string;
let file: string;
let book: CaravanBookDb;

const query = (sql: string): readonly (readonly unknown[])[] => book.db.exec(sql)[0]?.values ?? [];
const findings = (): readonly (readonly unknown[])[] =>
  query(`SELECT finding_text, disposition, addressed_commit_sha, addressed_at IS NOT NULL FROM caravan_review_findings ORDER BY finding_index`);

async function ingest(text: string): Promise<void> {
  fs.writeFileSync(file, text);
  const result = await runJudgmentLogIncremental({ db: book.db, tasksDir: dir, workspacePath: dir, logger: noop });
  expect(result.items_failed).toBe(0);
}

beforeEach(async () => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'jl-reviews-'));
  const task = path.join(dir, 'TASK-20261228-x');
  fs.mkdirSync(task);
  file = path.join(task, 'log.md');
  book = await openCaravanBookDb(':memory:');
});
afterEach(() => {
  book.close();
  fs.rmSync(dir, { recursive: true, force: true });
});

it('ブロックをレビュー 1 件、項目を指摘 1 件にし、対象・信頼区分・実体・辺を入れる', async () => {
  await ingest(BASE);
  expect(query(`SELECT source_kind, source_ref, source_path, reviewer, trust, severity_overall, reviewed_at FROM caravan_reviews`)).toEqual([
    ['judgment_log', `${S}#TASK-20261228-x:L1`, file, 'claude+codex', 'external', 'warn', '2026-12-28T01:00:00.000Z'],
  ]);
  expect(query(`SELECT severity, category, target_file_path, target_line_start, extracted_by FROM caravan_review_findings ORDER BY finding_index`)).toEqual([
    ['warn', 'logic', 'packages/a/src/foo.ts', 12, 'parser:judgment_log'],
    ['warn', 'design', 'packages/a/src/bar.ts', 4, 'parser:judgment_log'],
    ['info', 'naming', 'packages/a/src/baz.ts', null, 'parser:judgment_log'],
  ]);
  expect(query(`SELECT COUNT(*) FROM caravan_edges WHERE predicate = 'flagged'`)).toEqual([[3]]);
});

it('指摘の無いブロックからはレビューを作らない', async () => {
  await ingest(block('- 決定: マージ前レビューの指摘なし（code-reviewer）'));
  expect(query(`SELECT COUNT(*) FROM caravan_reviews`)).toEqual([[0]]);
});

it('追記して読み直しても ID が変わらず、自動照合のリンクと最初に見た時刻を保つ', async () => {
  await ingest(BASE);
  const ids = query(`SELECT id, recorded_at FROM caravan_review_findings ORDER BY id`);
  book.db.run(`UPDATE caravan_review_findings SET addressed_commit_sha = 'auto', addressed_at = '2026-12-28T03:00:00.000Z' WHERE finding_index = 5`);
  await ingest(BASE + block('- 却下: レビュー指摘 #2。理由: 1 か所だけ'));
  expect(query(`SELECT id, recorded_at FROM caravan_review_findings ORDER BY id`)).toEqual(ids);
  expect(findings()).toEqual([
    ['null 参照\n\n落ちる', null, 'auto', 1],
    ['関数分割', 'dismissed', null, 1],
    ['命名', null, null, 0],
  ]);
});

it('レビュー対処の番号が、同じ log.md の指摘を対処済みにし、コミットへの辺を張る', async () => {
  await ingest(BASE + block(`- レビュー対処: #1 → ${SHA}`));
  expect(findings()[0]).toEqual(['null 参照\n\n落ちる', 'fixed', SHA, 1]);
  expect(query(`SELECT confidence_label FROM caravan_edges WHERE predicate = 'addresses'`)).toEqual([['EXTRACTED']]);
  expect(query(`SELECT COUNT(*) FROM caravan_failed_items`)).toEqual([[0]]);
});

it('直した・却下した指摘は未対処の一覧に出ず、残りは出る', async () => {
  await ingest(BASE + block('- 決定: 指摘 #1 を直した', '- 却下: 指摘 #2。理由: 1 か所', '- 残り: 指摘 #3 は次回'));
  expect(listUnaddressedReviewFindings({ db: book.db }).map((f) => f.target_file_path)).toEqual(['packages/a/src/baz.ts']);
});

it('対処の行が消えたら未対処へ戻し、指摘の行が消えたら実体と辺ごと消す', async () => {
  await ingest(BASE + block(`- レビュー対処: #1 → ${SHA}`));
  await ingest(BASE);
  expect(findings()[0]).toEqual(['null 参照\n\n落ちる', null, null, 0]);
  expect(query(`SELECT COUNT(*) FROM caravan_edges WHERE predicate = 'addresses'`)).toEqual([[0]]);
  await ingest(block('- 決定: 何か'));
  for (const sql of [
    `SELECT COUNT(*) FROM caravan_reviews`,
    `SELECT COUNT(*) FROM caravan_review_findings`,
    `SELECT COUNT(*) FROM caravan_edges WHERE source_type = 'review'`,
    `SELECT COUNT(*) FROM caravan_entities WHERE type IN ('Review', 'ReviewFinding')`,
  ]) expect(query(sql)).toEqual([[0]]);
});

it('log.md が消えたら、そこから作ったレビューも消す', async () => {
  await ingest(BASE);
  const other = path.join(dir, 'TASK-20261228-y');
  fs.mkdirSync(other);
  fs.writeFileSync(path.join(other, 'log.md'), block('- 決定: 何か'));
  fs.rmSync(path.dirname(file), { recursive: true });
  await runJudgmentLogIncremental({ db: book.db, tasksDir: dir, workspacePath: dir, logger: noop });
  expect(query(`SELECT COUNT(*) FROM caravan_reviews`)).toEqual([[0]]);
});

it('同じ行に別の指摘が来たら、前の指摘の対処と辺を引き継がない', async () => {
  await ingest(BASE + block(`- レビュー対処: #1 → ${SHA}`));
  const [[first]] = query(`SELECT finding_entity_id FROM caravan_review_findings WHERE finding_index = 5`);
  book.db.run(`UPDATE caravan_review_findings SET addressed_commit_sha = 'auto', addressed_at = '2026-12-28T03:00:00.000Z' WHERE finding_index = 7`);
  // 先頭の指摘（2 行）を消すと、#2 が #1 の行へ、#3 が次の行へずれる
  await ingest(BASE.replace(/- 指摘: #1.*\n.*\n/, ''));
  expect(findings()).toEqual([
    ['関数分割', null, null, 0],
    ['命名', null, null, 0],
  ]);
  expect(query(`SELECT finding_index FROM caravan_review_findings WHERE finding_entity_id = '${String(first)}'`)).toEqual([[5]]);
  expect(query(`SELECT COUNT(*) FROM caravan_edges WHERE predicate = 'addresses'`)).toEqual([[0]]);
});

it('別の log.md が付けた対処は、元の log.md を読み直しても残る', async () => {
  await ingest(BASE);
  const [[id]] = query(`SELECT id FROM caravan_review_findings WHERE finding_index = 5`);
  const other = path.join(dir, 'TASK-20261228-y');
  fs.mkdirSync(other);
  fs.writeFileSync(path.join(other, 'log.md'), block(`- レビュー対処: #${String(id)} → ${SHA}`));
  await ingest(BASE);
  expect(findings()[0]).toEqual(['null 参照\n\n落ちる', 'fixed', SHA, 1]);
  await ingest(BASE + block('- 残り: 指摘 #1 の実機での確認'));
  expect(findings()[0]).toEqual(['null 参照\n\n落ちる', 'fixed', SHA, 1]);
});

it('指摘を消した回に、全文索引からも除く', async () => {
  const hits = (): unknown => query(`SELECT COUNT(*) FROM caravan_entities_fts`)[0][0];
  await ingest(BASE);
  rebuildContentlessFtsIndexes(book.db);
  const before = Number(hits());
  await ingest(BASE.replace(/- 指摘: #3.*\n/, ''));
  expect(hits()).toBe(before - 1);
});

it('対処したコミットの実体が既にあれば、表示名を変えない', async () => {
  await ingest(BASE + block(`- レビュー対処: #1 → ${SHA}`));
  book.db.run(`UPDATE caravan_entities SET display_name = 'abcdef123456' WHERE type = 'Commit'`);
  await ingest(BASE + block(`- レビュー対処: #1 → ${SHA}`, '- 決定: 何か'));
  expect(query(`SELECT display_name FROM caravan_entities WHERE type = 'Commit'`)).toEqual([['abcdef123456']]);
});

it('コミット・バグとの結び付けに失敗したら、取り込みと実行台帳を partial にする', async () => {
  // activity.db の代わりに、必要な表の無い空の DB をつなぐ
  book.db.run(`ATTACH DATABASE ':memory:' AS trail`);
  book.db.run(`CREATE TABLE trail.activity_session_commits (commit_hash TEXT)`);
  fs.writeFileSync(file, BASE);
  const result = await runJudgmentLogIncremental({ db: book.db, tasksDir: dir, workspacePath: dir, logger: noop });
  expect(result).toMatchObject({ status: 'partial', items_processed: 1, items_failed: 0 });
  expect(query(`SELECT status FROM caravan_pipeline_runs WHERE scope = 'judgment_log_incremental'`)).toEqual([['partial']]);
});
