import type { CaravanDbConnection } from '../db/connection/types';
import { describeError, PipelineRunLedger } from './PipelineRunLedger';
import { fromTrailGraph } from '../ingest/code/fromTrailGraph';
import { ingestDecisionComments, type DecisionCommentItem } from '../ingest/code/extractComments';
import { extractCommitRationale } from '../ingest/code/extractCommitRationale';
import { noopLogger, type CaravanLogger } from '../logger';
// typescript には依存しない。code graph は trail-db の activity_current_code_graphs、
// decision comment は trail-db の activity_code_decision_comments（analyze-child が永続化）から読む。

const SCOPE = 'code_incremental';
const DEFAULT_SINCE = '1970-01-01T00:00:00.000Z';

export interface CodeIncrementalResult {
  status: 'success' | 'partial' | 'error' | 'skipped';
  items_processed: number;
  entities_inserted: number;
  edges_inserted: number;
  duration_ms: number;
}

function readPipelineState(db: CaravanDbConnection): { last_processed_at: string } {
  const stmt = db.prepare(
    `SELECT last_processed_at FROM caravan_pipeline_state WHERE scope = ?`
  );
  try {
    const row = stmt.get(SCOPE);
    if (row) return { last_processed_at: (row['last_processed_at'] as string) || DEFAULT_SINCE };
    return { last_processed_at: DEFAULT_SINCE };
  } finally {
    stmt.free?.();
  }
}

function upsertPipelineState(
  db: CaravanDbConnection,
  opts: { status: string; last_processed_at?: string; error_detail?: string }
): void {
  const { status, last_processed_at, error_detail } = opts;
  db.run(
    `INSERT INTO caravan_pipeline_state
       (scope, status, last_processed_at, error_detail)
     VALUES (?, ?, ?, ?)
     ON CONFLICT(scope) DO UPDATE SET
       status            = excluded.status,
       last_processed_at = CASE
         WHEN excluded.last_processed_at = '' THEN last_processed_at
         ELSE excluded.last_processed_at
       END,
       error_detail      = excluded.error_detail`,
    [SCOPE, status, last_processed_at ?? '', error_detail ?? '']
  );
}


/** 取込件数の集計。各ステップが参照で更新する。 */
type CodeIngestTotals = {
  items_processed: number;
  entities_inserted: number;
  edges_inserted: number;
};

/** activity_current_code_graphs の更新時刻。行が無ければ null（＝skip 判定へ）。 */
function readGraphUpdatedAt(db: CaravanDbConnection, repoName: string): string | null {
  // Phase H-3: trail.activity_current_code_graphs から repo_name 列を撤去した。attach 済 trail スキーマの
  // repos を JOIN して repo_name → repo_id を解決し、repo_id で絞る (クロス DB JOIN)。
  const stmt = db.prepare(
    `SELECT g.updated_at FROM trail.activity_current_code_graphs g
       JOIN trail.activity_repos r ON r.repo_id = g.repo_id
      WHERE r.repo_name = ?`
  );
  try {
    const row = stmt.get(repoName);
    if (row) return (row['updated_at'] as string) ?? null;
    return null;
  } finally {
    stmt.free?.();
  }
}

/** trail.activity_code_decision_comments から抽出済み decision comment を読む。 */
function readDecisionComments(db: CaravanDbConnection, repoName: string): DecisionCommentItem[] {
  const cStmt = db.prepare(
    `SELECT c.file_path, c.line, c.comment_text, c.symbol_name
       FROM trail.activity_code_decision_comments c
       JOIN trail.activity_repos r ON r.repo_id = c.repo_id
      WHERE r.repo_name = ?`
  );
  try {
    const rows = cStmt.all(repoName) as Array<{
      file_path: string;
      line: number;
      comment_text: string;
      symbol_name: string | null;
    }>;
    return rows.map((r) => ({
      filePath: r.file_path,
      line: r.line,
      text: r.comment_text,
      symbolName: r.symbol_name ?? null,
    }));
  } finally {
    cStmt.free?.();
  }
}

/**
 * ステップ 5: ingestDecisionComments（trail.activity_code_decision_comments を読む）。
 * decision comment の AST 走査は analyze-child へ移設済み。ここでは抽出済みデータを
 * trail-db から読み caravan-book DB へ ingest するのみ（typescript 非依存）。
 */
function runDecisionCommentsStep(args: {
  db: CaravanDbConnection;
  repoName: string;
  recordedAt: string;
  totals: CodeIngestTotals;
  logger: CaravanLogger;
}): boolean {
  const { db, repoName, recordedAt, totals, logger } = args;
  try {
    const comments = readDecisionComments(db, repoName);
    const stats = ingestDecisionComments({ db, comments, repoName, recordedAt, logger });
    totals.entities_inserted += stats.decisions_inserted;
    totals.edges_inserted += stats.edges_inserted;
    return true;
  } catch (err) {
    logger.error(`[anytime-memory] runCodeIncremental: ingestDecisionComments failed`, err);
    return false;
  }
}

/** ステップ 6: extractCommitRationale。 */
function runCommitRationaleStep(args: {
  db: CaravanDbConnection;
  repoName: string;
  cursor: { lastProcessedAt: string; recordedAt: string };
  totals: CodeIngestTotals;
  logger: CaravanLogger;
}): boolean {
  const { db, repoName, cursor, totals, logger } = args;
  try {
    const stats = extractCommitRationale({
      db,
      repoName,
      sinceCommittedAt: cursor.lastProcessedAt === DEFAULT_SINCE ? null : cursor.lastProcessedAt,
      recordedAt: cursor.recordedAt,
      logger,
    });
    totals.entities_inserted += stats.decisions_inserted;
    totals.edges_inserted += stats.edges_inserted;
    return true;
  } catch (err) {
    logger.error(`[anytime-memory] runCodeIncremental: extractCommitRationale failed`, err);
    return false;
  }
}

/**
 * Incremental pipeline that reads `trail.activity_current_code_graphs` and runs the
 * code ingest pipeline (fromTrailGraph, ingestDecisionComments,
 * extractCommitRationale) when the graph has been updated since the last run.
 *
 * typescript には依存しない。decision comment は `trail.activity_code_decision_comments`（analyze-child が永続化）から読む。
 *
 * The trail DB must already be ATTACHed as "trail" on `db`.
 */
export async function runCodeIncremental(opts: {
  db: CaravanDbConnection;
  repoName: string;
  logger?: CaravanLogger;
}): Promise<CodeIncrementalResult> {
  const { db, repoName } = opts;
  const logger = opts.logger ?? noopLogger;
  const startedAt = new Date().toISOString();
  const startMs = Date.now();

  // ── 1. Read last_processed_at ────────────────────────────────────────────
  const { last_processed_at } = readPipelineState(db);

  // ── 2. Read activity_current_code_graphs.updated_at ───────────────────────────────
  const graphUpdatedAt = readGraphUpdatedAt(db, repoName);

  if (graphUpdatedAt === null) {
    logger.info(
      `[anytime-memory] runCodeIncremental: no code graph found for repo "${repoName}" — skipping`
    );
    return { status: 'skipped', items_processed: 0, entities_inserted: 0, edges_inserted: 0, duration_ms: 0 };
  }

  if (graphUpdatedAt <= last_processed_at) {
    logger.info(
      `[anytime-memory] runCodeIncremental: graph not updated (updated_at=${graphUpdatedAt}, last_processed_at=${last_processed_at}) — skipping`
    );
    return { status: 'skipped', items_processed: 0, entities_inserted: 0, edges_inserted: 0, duration_ms: 0 };
  }

  // ── 3. Insert pipeline_run (running) ─────────────────────────────────────
  const ledger = new PipelineRunLedger({ db, scope: SCOPE, wave: 'memory', tier: 3, logger });
  ledger.start(startedAt);
  upsertPipelineState(db, { status: 'running' });

  const totals: CodeIngestTotals = { items_processed: 0, entities_inserted: 0, edges_inserted: 0 };
  let hasIngestFailure = false;
  // 失敗理由を run 行の error_detail へ残すため蓄積する。旧実装は boolean だけを
  // 持っており、partial の理由がどこにも残らなかった。
  const failureDetails: string[] = [];

  const recordedAt = new Date().toISOString();

  // ── 4. fromTrailGraph ────────────────────────────────────────────────────
  //
  // `graphIngestOk` は「この graph をコードグラフ由来の取込が消化しきったか」を表し、
  // ウォーターマークの前進条件（7.）を決める。コードグラフを消費するのは 4. だけなので、
  // 5. / 6.（decision comment・commit rationale）の失敗はここに含めない。
  let graphIngestOk = true;
  try {
    const stats = fromTrailGraph({ db, repoName, recordedAt, logger });
    totals.items_processed += stats.packages_upserted + stats.files_upserted;
    totals.entities_inserted += stats.packages_upserted + stats.files_upserted;
    totals.edges_inserted += stats.edges_inserted;
  } catch (err) {
    logger.error(`[anytime-memory] runCodeIncremental: fromTrailGraph failed`, err);
    failureDetails.push(`fromTrailGraph: ${describeError(err)}`);
    hasIngestFailure = true;
    graphIngestOk = false;
  }

  // ── 5. ingestDecisionComments（trail.activity_code_decision_comments を読む）─────────
  if (!runDecisionCommentsStep({ db, repoName, recordedAt, totals, logger })) {
    hasIngestFailure = true;
  }

  // ── 6. extractCommitRationale ────────────────────────────────────────────
  if (
    !runCommitRationaleStep({
      db,
      repoName,
      cursor: { lastProcessedAt: last_processed_at, recordedAt },
      totals,
      logger,
    })
  ) {
    hasIngestFailure = true;
  }

  const finalStatus = hasIngestFailure ? 'partial' : 'success';

  // ── 7. UPDATE pipeline_state ────────────────────────────────────────────
  //
  // ウォーターマークは、この graph をコードグラフ由来の取込（4.）が消化しきった run で
  // のみ前進させる。`last_processed_at` を省くと upsertPipelineState は既存値を据え置くので、
  // 次サイクルが同じ graph を再取込する。
  //
  // 判定に `hasIngestFailure` を混ぜないのは、5. / 6.（decision comment・commit rationale）の
  // 失敗がウォーターマークの意味（＝どの graph まで取り込んだか）と無関係だからである。混ぜると
  // それらが恒久的に失敗する状態に入った時点でウォーターマークが永久に固まり、全量取込が毎
  // サイクル回り続ける（6. は据え置き中 sinceCommittedAt=null で git 全履歴を走る）。
  if (!graphIngestOk) {
    logger.warn?.(
      `[anytime-memory] runCodeIncremental: コードグラフ取込が完走しなかったため ` +
        `ウォーターマークを据え置く (repo="${repoName}")`
    );
  }
  upsertPipelineState(db, {
    status: 'idle',
    last_processed_at: graphIngestOk ? graphUpdatedAt : undefined,
  });

  // ── 8. finalize pipeline_run ────────────────────────────────────────────
  ledger.finish(finalStatus, totals, failureDetails.join('\n'));

  return {
    status: finalStatus,
    ...totals,
    duration_ms: Date.now() - startMs,
  };
}
