/**
 * AC-10（mcp-trail 要件定義書）: R2 の全項目に信頼区分が付き、除外を指定した区分の項目が 0 件になる。
 * 外部由来（Codex のレビュー）・エージェント生成（セッションのレビュー）・一次記録
 * （修正コミット）を混ぜた DB で、R2 の取得 7 本を呼んで確かめる。
 */
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { openCaravanBookDb } from '../../src/db/connection';
import { getBugCausality } from '../../src/retrieve/getBugCausality';
import { getBugHistory } from '../../src/retrieve/getBugHistory';
import { getPlanContext } from '../../src/retrieve/getPlanContext';
import { getReviewHistory } from '../../src/retrieve/getReviewHistory';
import { listRecurringBugs } from '../../src/retrieve/listRecurringBugs';
import { listReviewTargetHints } from '../../src/retrieve/listReviewTargetHints';
import { listUnaddressedReviewFindings } from '../../src/retrieve/listUnaddressedReviewFindings';
import { TRUSTS, type Trust } from '../../src/retrieve/trust';

const NOW = new Date().toISOString();
const FILE = 'packages/web-app/src/auth.ts';
const logger = { info: jest.fn(), warn: jest.fn(), error: jest.fn() };

let tmpDir: string;
let handle: Awaited<ReturnType<typeof openCaravanBookDb>>;

function run(sql: string, params: ReadonlyArray<string | number | null> = []): void {
  handle.db.run(sql, params);
}

function review(id: string, reviewer: string, trust: Trust): void {
  run(
    `INSERT INTO caravan_reviews
       (source_path, id, source_kind, source_ref, target_kind, title, reviewer, reviewed_at, recorded_at, trust)
     VALUES ('log.md', ?, ?, ?, 'code', 'authguard review', ?, ?, ?, ?)`,
    [id, 'judgment_log', `ref-${id}`, reviewer, NOW, NOW, trust],
  );
}

function finding(id: string, reviewId: string, extractedBy: string): void {
  run(
    `INSERT INTO caravan_review_findings
       (id, review_id, finding_index, target_file_path, severity, finding_text, recorded_at, extracted_by)
     VALUES (?, ?, 0, ?, 'error', 'authguard の検証が無い', ?, ?)`,
    [id, reviewId, FILE, NOW, extractedBy],
  );
}

beforeAll(async () => {
  tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'caravan-trust-items-'));
  handle = await openCaravanBookDb(path.join(tmpDir, 'caravan-book.db'));
  review('r-session', 'pr-review-toolkit:code-reviewer', 'agent');
  review('r-codex', 'codex', 'external');
  finding('f-agent', 'r-session', 'parser:session');
  finding('f-ext', 'r-codex', 'parser:review_doc');

  for (const id of ['bf1', 'bf2']) {
    run(
      `INSERT INTO caravan_bug_fixes
         (id, commit_sha, package, category, subject_summary,
          affected_file_paths_json, committed_at, recorded_at, workspace)
       VALUES (?, ?, 'web-app', 'regression', 'authguard crash', ?, ?, ?, 'test-repo')`,
      [id, `sha-${id}`, JSON.stringify([FILE]), NOW, NOW],
    );
  }
});

afterAll(() => {
  handle.close();
  fs.rmSync(tmpDir, { recursive: true, force: true });
});

/** 出典の配列か。"<種別>:<ID>" の形で判定する */
function isSourceRefList(value: unknown): boolean {
  return Array.isArray(value) && value.length > 0 && value.every((v) => typeof v === 'string' && v.includes(':'));
}

/** 応答のうち出典（source / sources）を持つ項目をすべて集める。R2 の「項目」は出典を持つものと定義する（AC-09） */
function itemsOf(value: unknown, out: Array<Record<string, unknown>> = []): Array<Record<string, unknown>> {
  if (Array.isArray(value)) {
    for (const v of value) itemsOf(v, out);
  } else if (value !== null && typeof value === 'object') {
    const obj = value as Record<string, unknown>;
    if (typeof obj['source'] === 'string' || isSourceRefList(obj['sources'])) out.push(obj);
    for (const v of Object.values(obj)) itemsOf(v, out);
  }
  return out;
}

function callAll(exclude: Trust[] | undefined): Record<string, unknown> {
  const db = handle.db;
  return {
    get_bug_history: getBugHistory({ db, logger, exclude_trust: exclude }),
    get_review_history: getReviewHistory({ db, exclude_trust: exclude }),
    list_unaddressed_review_findings: listUnaddressedReviewFindings({ db, exclude_trust: exclude }),
    list_recurring_bugs: [
      ...listRecurringBugs({ db, package: 'web-app', logger, exclude_trust: exclude }),
      ...listRecurringBugs({ db, file_path: FILE, logger, exclude_trust: exclude }),
    ],
    list_review_target_hints: listReviewTargetHints({ db, logger, exclude_trust: exclude }),
    get_bug_causality: getBugCausality(db, { file_path: FILE, exclude_trust: exclude }),
    get_plan_context: getPlanContext(db, { target_paths: [FILE], exclude_trust: exclude }),
  };
}

describe('R2 の各項目に信頼区分がある（AC-10 前半）', () => {
  it('除外を指定しなければ、全ツールの全項目に区分が付き、3 区分とも現れる', () => {
    const results = callAll(undefined);
    const seen = new Set<unknown>();
    for (const [tool, result] of Object.entries(results)) {
      const items = itemsOf(result);
      expect({ tool, empty: items.length === 0 }).toEqual({ tool, empty: false });
      for (const item of items) {
        expect({ tool, source: item['source'] ?? item['sources'], trust: TRUSTS.includes(item['trust'] as Trust) })
          .toEqual({ tool, source: item['source'] ?? item['sources'], trust: true });
        seen.add(item['trust']);
      }
    }
    expect([...seen].sort()).toEqual(['agent', 'external', 'primary']);
  });

  it('区分は写像表どおり（Codex は external、セッションのレビューは agent、修正コミットは primary）', () => {
    const r = callAll(undefined);
    const findings = r['list_unaddressed_review_findings'] as Array<{ finding_id: string; trust: Trust }>;
    expect(Object.fromEntries(findings.map((f) => [f.finding_id, f.trust]))).toEqual({
      'f-agent': 'agent',
      'f-ext': 'external',
    });
    const reviews = r['get_review_history'] as Array<{ review_id: string; trust: Trust }>;
    expect(Object.fromEntries(reviews.map((v) => [v.review_id, v.trust]))).toEqual({
      'r-session': 'agent',
      'r-codex': 'external',
    });
    const groups = r['list_recurring_bugs'] as Array<{ grouping: string; trust: Trust }>;
    expect(groups.map((g) => [g.grouping, g.trust])).toEqual([
      ['package', 'primary'],
      ['file_path', 'primary'],
    ]);
    const history = r['get_bug_history'] as Array<{ trust: Trust }>;
    expect(history.map((h) => h.trust)).toEqual(['primary', 'primary']);
  });
});

describe('除外した区分の項目が 0 件になる（AC-10 後半）', () => {
  it.each([
    [['external'] as Trust[]],
    [['agent', 'external'] as Trust[]],
    [['primary'] as Trust[]],
    [['primary', 'agent'] as Trust[]],
  ])('exclude_trust = %j', (exclude) => {
    const results = callAll(exclude);
    for (const [tool, result] of Object.entries(results)) {
      const leaked = itemsOf(result).filter((item) => exclude.includes(item['trust'] as Trust));
      expect({ tool, leaked }).toEqual({ tool, leaked: [] });
    }
  });

  it('agent と external を除外しても、修正コミットの事実（primary）は返る', () => {
    const r = callAll(['agent', 'external']);
    expect(r['get_bug_history'] as unknown[]).toHaveLength(2);
    const cards = (r['get_bug_causality'] as { cards: Array<{ trust: Trust }> }).cards;
    expect(cards.map((c) => c.trust)).toEqual(['primary', 'primary']);
  });
});
