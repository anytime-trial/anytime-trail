import { entityId } from '../../canonical/entityId';
import type { CaravanDbConnection } from '../../db/connection/types';
import type { DerivedFinding, DerivedReview } from '../../ingest/judgment-log/deriveJudgmentLog';
import { upsertCommitEntity } from '../../ingest/bug-history/persist';
import { maxSeverity } from '../../ingest/review/findingHelpers';
import { normalizeTargetPath } from '../../ingest/review/normalizeTargetPath';
import { isTrailDbAttached } from '../../retrieve/incomplete';
import { reviewTrust } from '../../retrieve/trust';
import { addressesEdgeId } from './clearJudgmentLogDerivedRows';

/** `caravan_reviews.source_kind`。レビューの取り込み元は log.md だけ（spec 31.trail/24 §8） */
export const JUDGMENT_LOG_REVIEW_KIND = 'judgment_log';
export const JUDGMENT_LOG_EXTRACTED_BY = 'parser:judgment_log';

const BODY_EXCERPT_MAX = 4096;

export interface UpsertReviewsContext {
  readonly db: CaravanDbConnection;
  readonly sourcePath: string;
  readonly now: string;
}

/**
 * 1 つの log.md のレビューと指摘を、DB の状態に合わせる（FR-JL-14）。
 *
 * ID はセッション・タスク・行番号から決まり、読み直しても変わらない。行を消して入れ直さずに上書きするのは、
 * コミットとの自動照合・バグとの辺・最初に見た時刻を、追記のたびに失わないため。
 * log.md から無くなった指摘と、同じ行の別の指摘に変わったものだけを消す。呼び出し側のトランザクションの中で呼ぶ。
 *
 * @returns 消した実体の数（1 以上なら、呼び出し側が全文索引を作り直す）
 */
export function upsertReviews(ctx: UpsertReviewsContext, taskId: string, reviews: readonly DerivedReview[]): number {
  let removed = 0;
  const reviewIds = new Set<string>();
  const findingIds = new Set<string>();
  for (const review of reviews) {
    // 先頭の `<セッション ID>#` は、指示との対応とワークスペースの解決が読む
    const sourceRef = `${review.sessionId}#${taskId}:L${review.lineNo}`;
    const reviewId = entityId('Review', sourceRef);
    reviewIds.add(reviewId);
    upsertReview(ctx, reviewId, sourceRef, taskId, review);
    for (const finding of review.findings) {
      const findingId = entityId('finding_row', `${reviewId}:${finding.lineNo}`);
      findingIds.add(findingId);
      removed += deleteIfReplaced(ctx.db, findingId, finding);
      upsertFinding(ctx, reviewId, findingId, review, finding);
    }
  }
  return removed + deleteMissing(ctx, reviewIds, findingIds);
}

/** 消えた log.md のレビューと指摘を消し、消した実体の数を返す。 */
export function deleteReviewsOfSource(db: CaravanDbConnection, sourcePath: string): number {
  return deleteMissing({ db, sourcePath }, new Set(), new Set());
}

/**
 * 同じ行に別の指摘が来ていたら、前の指摘を対処・辺ごと消す（ID は行番号で決まるため、上書きすると引き継いでしまう）。
 * 保存済みのパスはリポジトリの解決で前後が伸び縮みするので、片方がもう片方の末尾なら同じ対象とみなす。
 */
function deleteIfReplaced(db: CaravanDbConnection, findingId: string, f: DerivedFinding): number {
  const row = db.exec(
    `SELECT finding_text, target_file_path, finding_entity_id FROM caravan_review_findings WHERE id = ?`,
    [findingId],
  )[0]?.values[0];
  if (row === undefined) return 0;
  const [stored, written] = [String(row[1] ?? ''), normalizeTargetPath(f.path)?.path ?? f.path];
  if (String(row[0]) === f.text && (stored.endsWith(written) || written.endsWith(stored))) return 0;
  db.run(`DELETE FROM caravan_review_findings WHERE id = ?`, [findingId]);
  deleteEntity(db, String(row[2]));
  return 1;
}

function upsertReview(
  ctx: UpsertReviewsContext,
  reviewId: string,
  sourceRef: string,
  taskId: string,
  review: DerivedReview,
): void {
  const title = `${taskId} のレビュー記録`;
  const paths = [...new Set(review.findings.map((f) => f.path))];
  const counts = { error: 0, warn: 0, info: 0 };
  for (const f of review.findings) counts[f.severity] += 1;
  upsertEntity(ctx, reviewId, 'Review', sourceRef, title);
  ctx.db.run(
    `INSERT INTO caravan_reviews
       (id, source_kind, source_ref, source_path, review_entity_id, target_kind, target_refs_json, title, reviewer,
        severity_overall, summary, body_excerpt, reviewed_at, recorded_at, trust)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT(id) DO UPDATE SET
       source_path = excluded.source_path, target_kind = excluded.target_kind,
       target_refs_json = excluded.target_refs_json, title = excluded.title, reviewer = excluded.reviewer,
       severity_overall = excluded.severity_overall, summary = excluded.summary, body_excerpt = excluded.body_excerpt,
       reviewed_at = excluded.reviewed_at, trust = excluded.trust`,
    [
      reviewId, JUDGMENT_LOG_REVIEW_KIND, sourceRef, ctx.sourcePath, reviewId, targetKind(paths), JSON.stringify(paths),
      title, review.reviewer, maxSeverity(review.findings),
      `指摘 ${review.findings.length} 件（error ${counts.error} / warn ${counts.warn} / info ${counts.info}）`,
      review.findings.map((f) => f.text).join('\n---\n').slice(0, BODY_EXCERPT_MAX),
      review.reviewedAt, ctx.now, reviewTrust(JUDGMENT_LOG_REVIEW_KIND, review.reviewer),
    ],
  );
}

function targetKind(paths: readonly string[]): 'spec' | 'code' | 'mixed' {
  if (paths.every((p) => p.startsWith('spec/'))) return 'spec';
  return paths.every((p) => p.startsWith('packages/')) ? 'code' : 'mixed';
}

/**
 * 対象のパスは書かれたままに戻し、リポジトリの解決（resolveReviewTargets）を取り込みの後段でやり直させる。
 * 対処の列（addressed_*）は、log.md に対処が書かれているときだけ上書きする。
 * 別の log.md が付けた対処（addressed_source_path が残っている行）の状態は、このファイルに対処が無ければ保つ。
 * そのファイルは内容が変わらず読み直されないので、消すと戻らない。
 */
function upsertFinding(
  ctx: UpsertReviewsContext,
  reviewId: string,
  findingId: string,
  review: DerivedReview,
  f: DerivedFinding,
): void {
  const { db, now } = ctx;
  const canonical = `${reviewId}:${f.lineNo}`;
  const findingEntityId = entityId('ReviewFinding', canonical);
  upsertEntity(ctx, findingEntityId, 'ReviewFinding', canonical, f.text.split('\n')[0].slice(0, 100));
  db.run(
    `INSERT INTO caravan_review_findings
       (id, review_id, finding_entity_id, finding_index, target_file_path, target_line_start, target_line_end,
        category, severity, finding_text, suggestion_text, disposition, extracted_by, recorded_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT(id) DO UPDATE SET
       target_file_path = excluded.target_file_path, target_line_start = excluded.target_line_start,
       target_line_end = excluded.target_line_end, target_repo = NULL, target_inferred_by = NULL,
       category = excluded.category, severity = excluded.severity, finding_text = excluded.finding_text,
       suggestion_text = excluded.suggestion_text,
       disposition = CASE
         WHEN caravan_review_findings.addressed_source_path IS NOT NULL
              AND COALESCE(excluded.disposition, 'deferred') = 'deferred'
         THEN caravan_review_findings.disposition ELSE excluded.disposition END`,
    [
      findingId, reviewId, findingEntityId, f.lineNo, f.path, f.lineStart, f.lineEnd,
      f.category, f.severity, f.text, f.suggestion, f.disposition, JUDGMENT_LOG_EXTRACTED_BY, now,
    ],
  );
  db.run(
    `INSERT INTO caravan_edges
       (id, subject_entity_id, predicate, object_entity_id, valid_from, valid_to, recorded_at,
        source_type, source_ref, confidence, confidence_label, modality)
     VALUES (?, ?, 'flagged', ?, ?, NULL, ?, 'review', ?, 1.0, 'EXTRACTED', 'asserted')
     ON CONFLICT(id) DO NOTHING`,
    [
      entityId('edge', `flagged:${reviewId}:${findingEntityId}`), reviewId, findingEntityId, review.reviewedAt, now,
      `review_finding#${findingId}`,
    ],
  );
  if (f.resolvedAt !== null) resolveFinding(ctx, findingId, findingEntityId, f.commitSha, f.resolvedAt);
}

/** log.md に書かれた対処を入れる。自動照合が別のコミットへ張った辺は、書かれた内容を優先して消す。 */
function resolveFinding(
  ctx: UpsertReviewsContext,
  findingId: string,
  findingEntityId: string,
  writtenSha: string | null,
  resolvedAt: string,
): void {
  const { db } = ctx;
  const sha = writtenSha === null ? null : fullCommitSha(db, writtenSha);
  db.run(`DELETE FROM caravan_edges WHERE predicate = 'addresses' AND object_entity_id = ?`, [findingEntityId]);
  db.run(
    `UPDATE caravan_review_findings
        SET addressed_commit_sha = ?, addressed_at = ?, addressed_signals_json = '["judgment_log"]',
            addressed_source_path = ?
      WHERE id = ?`,
    [sha, resolvedAt, ctx.sourcePath, findingId],
  );
  if (sha !== null) insertAddressesEdge(ctx, sha, findingId, findingEntityId, resolvedAt);
}

/** Commit → addresses → ReviewFinding の辺（1.0 / EXTRACTED）を、コミットの実体ごと入れる。 */
export function insertAddressesEdge(
  ctx: UpsertReviewsContext,
  sha: string,
  findingId: string,
  findingEntityId: string,
  addressedAt: string,
): void {
  const commitEntityId = upsertCommitEntity(ctx.db, { commitSha: sha, recordedAt: ctx.now });
  ctx.db.run(
    `INSERT INTO caravan_edges
       (id, subject_entity_id, predicate, object_entity_id, valid_from, valid_to, recorded_at,
        source_type, source_ref, confidence, confidence_label, modality)
     VALUES (?, ?, 'addresses', ?, ?, NULL, ?, 'review', ?, 1.0, 'EXTRACTED', 'asserted')
     ON CONFLICT(id) DO UPDATE SET
       confidence = 1.0, confidence_label = 'EXTRACTED', valid_to = NULL, source_ref = excluded.source_ref`,
    [addressesEdgeId(sha, findingEntityId), commitEntityId, findingEntityId, addressedAt, ctx.now, `review_finding#${findingId}`],
  );
}

/**
 * 短い SHA を、取り込み済みのコミットの完全な SHA にする。コミットの実体は完全な SHA で作られるため、
 * 短いままだと同じコミットの実体が 2 つできる。activity.db が無いか、1 つに決まらなければ短いまま使う。
 */
function fullCommitSha(db: CaravanDbConnection, sha: string): string {
  if (sha.length === 40 || !isTrailDbAttached(db)) return sha;
  const rows = db.exec(
    `SELECT DISTINCT commit_hash FROM trail.activity_session_commits
      WHERE commit_hash >= ? AND commit_hash < ? LIMIT 2`,
    [sha, `${sha}g`],
  )[0]?.values ?? [];
  return rows.length === 1 ? String(rows[0][0]) : sha;
}

function upsertEntity(ctx: UpsertReviewsContext, id: string, type: string, canonical: string, display: string): void {
  ctx.db.run(
    `INSERT INTO caravan_entities
       (id, type, canonical_name, display_name, aliases_json, tags_json, attributes_json,
        first_seen_at, last_updated_at, recorded_at)
     VALUES (?, ?, ?, ?, '[]', '[]', '{}', ?, ?, ?)
     ON CONFLICT(id) DO UPDATE SET display_name = excluded.display_name, last_updated_at = excluded.last_updated_at
      WHERE display_name <> excluded.display_name`,
    [id, type, canonical, display, ctx.now, ctx.now, ctx.now],
  );
}

function deleteMissing(
  ctx: Pick<UpsertReviewsContext, 'db' | 'sourcePath'>,
  reviewIds: ReadonlySet<string>,
  findingIds: ReadonlySet<string>,
): number {
  const { db, sourcePath } = ctx;
  let removed = 0;
  const select = (sql: string): string[][] => (db.exec(sql, [sourcePath])[0]?.values ?? []).map((r) => r.map(String));
  // FK の CASCADE は foreign_keys=OFF の接続では効かないので、辺・子・親の順に明示して消す
  for (const [id, findingEntityId] of select(
    `SELECT f.id, f.finding_entity_id FROM caravan_review_findings f
       JOIN caravan_reviews r ON r.id = f.review_id WHERE r.source_path = ?`,
  )) {
    if (findingIds.has(id)) continue;
    db.run(`DELETE FROM caravan_review_findings WHERE id = ?`, [id]);
    deleteEntity(db, findingEntityId);
    removed += 1;
  }
  for (const [id] of select(`SELECT id FROM caravan_reviews WHERE source_path = ?`)) {
    if (reviewIds.has(id)) continue;
    db.run(`DELETE FROM caravan_reviews WHERE id = ?`, [id]);
    deleteEntity(db, id);
    removed += 1;
  }
  return removed;
}

function deleteEntity(db: CaravanDbConnection, id: string): void {
  db.run(`DELETE FROM caravan_edges WHERE subject_entity_id = ? OR object_entity_id = ?`, [id, id]);
  db.run(`DELETE FROM caravan_entity_layout WHERE entity_id = ?`, [id]);
  db.run(`DELETE FROM caravan_entities WHERE id = ?`, [id]);
}
