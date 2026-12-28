import type { CaravanDbConnection } from '../db/connection/types';
import { parseFixCommit } from '../ingest/bug-history/parseFixCommit';
import { readAffectedFilePaths } from '../ingest/bug-history/readAffectedFilePaths';
import { inferIntroducedBy } from '../ingest/bug-history/inferIntroducedBy';
import { extractCommitBody } from '../ingest/bug-history/extractCommitBody';
import { upsertBugFix } from '../ingest/bug-history/persist';
import { entityId } from '../canonical/entityId';
import { noopLogger, type CaravanLogger } from '../logger';

const DEFAULT_SINCE = '1970-01-01T00:00:00.000Z';
const MAX_CONSECUTIVE_FAILURES = 5;
const PROGRESS_LOG_INTERVAL = 50;
/**
 * 同期 commit 処理を何件ごとに event loop へ yield するか。
 * 大量 commit を同期で回し続けると daemon のイベントループがブロックされ、
 * SIGTERM/disconnect ハンドラが走れず Extension Host 終了時に child が孤児化する。
 * 一定間隔で yield して graceful shutdown ハンドラが割り込めるようにする。
 */
const YIELD_INTERVAL = 100;

export interface BugHistoryIncrementalResult {
  status: 'success' | 'partial' | 'error';
  items_processed: number;
  bugs_inserted: number;
  duration_ms: number;
}

/**
 * 再開位置。このリポジトリで取り込み済みの不具合修正のうち、最も新しいコミットの日時を返す。
 *
 * 専用の進捗の表は持たず、取り込んだ結果そのものから求める。位置はリポジトリごとに決まるので、
 * 後から足したリポジトリの古いコミットも、ほかのリポジトリの進み具合に関係なく取り込まれる。
 * `workspace` が空の行（列を足す前の行のうち、所属を埋められなかったもの）は数えない。
 * 位置が古くなっても、取り込み済みのコミットは readFixCommits が SHA で除くので読み直さない。
 */
function readResumePosition(db: CaravanDbConnection, repoName: string): string {
  const stmt = db.prepare(`SELECT MAX(committed_at) AS last FROM caravan_bug_fixes WHERE workspace = ?`);
  try {
    const row = stmt.get(repoName);
    return (row?.['last'] as string | null) || DEFAULT_SINCE;
  } finally {
    stmt.free?.();
  }
}

interface CommitRow {
  commit_hash: string;
  commit_message: string;
  committed_at: string;
  repo_name: string;
  session_id: string | null;
}

/**
 * `caravan_bug_fixes.workspace` が空（列追加前に取り込まれた行）を、activity.db 側の
 * コミット所属リポジトリから埋める。
 *
 * 既に埋まっている行は触らない（`WHERE workspace = ''`）ので、毎回走らせても
 * 実質 1 度きりで、以降は 0 件更新になる。失敗しても取込本体は続ける
 * （選択肢の欠けは表示の劣化であって、取込を止める理由にならない）。
 */
export function backfillBugFixWorkspace(db: CaravanDbConnection, repoName: string, logger: CaravanLogger): void {
  try {
    db.run(
      `UPDATE caravan_bug_fixes
         SET workspace = ?
       WHERE workspace = ''
         AND commit_sha IN (
           SELECT sc.commit_hash
           FROM trail.activity_session_commits sc
           JOIN trail.activity_repos r ON r.repo_id = sc.repo_id
           WHERE r.repo_name = ?
         )`,
      [repoName, repoName],
    );
  } catch (err) {
    logger.error(
      `[anytime-memory] backfillBugFixWorkspace failed for repo=${repoName}: ${String(err)}, ` +
        `Stack: ${err instanceof Error ? err.stack : ''}`,
    );
  }
}

/**
 * 再開位置以降の、まだ取り込んでいない fix コミットを読む。
 *
 * 再開位置の日時は含めて読み、取り込み済みのコミットは SHA で除く。日時の比較だけで読むと、同じ日時の
 * コミットの途中で止まったときに残りを取りこぼす。SHA は workspace を問わずに照合する
 * （caravan_bug_fixes は commit_sha が一意で、同じコミットを持つ別のリポジトリが取り込み済みなら読み直さない。
 * 読み直すと、所属の上書きと再取り込みを交互に繰り返す）。
 *
 * Phase H-4: trail.activity_session_commits から repo_name 列を撤去した。attach 済 trail スキーマの repos を
 * JOIN して repo_name → repo_id を解決し、repo フィルタ・射影とも repos.repo_name で行う (クロス DB JOIN)。
 */
function readFixCommits(
  db: CaravanDbConnection,
  repoName: string,
  resumeFrom: string,
): CommitRow[] {
  const rows: CommitRow[] = [];
  const stmt = db.prepare(
    `SELECT sc.commit_hash, sc.commit_message, sc.committed_at, r.repo_name, sc.session_id
     FROM trail.activity_session_commits sc
     JOIN trail.activity_repos r ON r.repo_id = sc.repo_id
     WHERE r.repo_name = ? AND sc.committed_at >= ? AND sc.commit_message LIKE 'fix%'
       AND NOT EXISTS (SELECT 1 FROM caravan_bug_fixes bf WHERE bf.commit_sha = sc.commit_hash)
     ORDER BY sc.committed_at`
  );
  for (const r of stmt.iterate(repoName, resumeFrom)) {
    rows.push({
      commit_hash: String(r['commit_hash'] ?? ''),
      commit_message: String(r['commit_message'] ?? ''),
      committed_at: String(r['committed_at'] ?? ''),
      repo_name: String(r['repo_name'] ?? repoName),
      session_id: r['session_id'] == null ? null : String(r['session_id']),
    });
  }
  stmt.free?.();
  return rows;
}

/** 取込の進行状態。ループ制御（quarantine 判定）と集計を 1 つに束ねる。 */
type BugHistoryState = {
  totals: { items_processed: number; entities_inserted: number };
  bugsInserted: number;
  consecutiveFailures: number;
  hasPartialFailure: boolean;
};

/**
 * fix コミット 1 件を取り込む。
 * 失敗はログに出して連続失敗数を進め、成功で 0 へ戻す（quarantine 判定の入力）。
 */
function ingestFixCommit(args: {
  db: CaravanDbConnection;
  row: CommitRow;
  repo: { name: string; root: string };
  state: BugHistoryState;
  logger: CaravanLogger;
}): void {
  const { db, row, repo, state, logger } = args;
  const { totals } = state;

  const subject = row.commit_message.split('\n')[0] ?? '';
  const parsed = parseFixCommit({ subject });
  if (parsed === null) {
    // Pre-filter (LIKE 'fix%') may include non-fix commits (e.g. 'fixup:')
    return;
  }

  const recordedAt = new Date().toISOString();
  const commitSha = row.commit_hash;
  const committedAt = row.committed_at;
  const sessionId = row.session_id;
  const bugFixId = entityId('BugFix', commitSha);

  try {
    const affectedFilePaths = readAffectedFilePaths({ db, commitSha, repoName: repo.name, logger });
    const introResult = inferIntroducedBy({
      db,
      fixCommitSha: commitSha,
      affectedFilePaths,
      repoRoot: repo.root,
      logger,
    });

    upsertBugFix(db, {
      id: bugFixId,
      commitSha,
      pkg: parsed.package,
      category: parsed.category,
      subjectSummary: parsed.subject_summary,
      affectedFilePaths,
      committedAt,
      recordedAt,
      sessionId,
      introducedCommitSha: introResult.introduced_commit_sha,
      bodyExcerpt: extractCommitBody(row.commit_message),
      workspace: row.repo_name,
    });

    totals.items_processed += 1;
    totals.entities_inserted += 1;
    state.bugsInserted += 1;
    state.consecutiveFailures = 0;
  } catch (err) {
    logger.error(
      `[anytime-memory] runBugHistoryIncremental: failed to process commit=${commitSha}`, err
    );
    state.consecutiveFailures += 1;
    state.hasPartialFailure = true;
  }
}

export async function runBugHistoryIncremental(opts: {
  db: CaravanDbConnection;
  repoName: string;
  repoRoot: string;
  logger?: CaravanLogger;
}): Promise<BugHistoryIncrementalResult> {
  const { db, repoName, repoRoot } = opts;
  const logger = opts.logger ?? noopLogger;
  const startMs = Date.now();

  // ── 0. workspace 列の backfill ───────────────────────────────────────────
  // 020_workspace_scope.sql で足した列を既存行へ埋める。再開位置は workspace の一致する行から
  // 求めるため、ここで埋めないと過去分（実測 1,361 件）を毎回読み直すうえ、ワークスペースを
  // 指定した検索からも漏れ続ける。
  // 埋めるのはこの repo のコミットに紐づく行だけ（他リポジトリの行には触らない）。
  backfillBugFixWorkspace(db, repoName, logger);

  // ── 1. 再開位置を求める ──────────────────────────────────────────────────
  const resumeFrom = readResumePosition(db, repoName);

  // ── 2. Query fix commits from trail DB ─────────────────────────────────
  const rows = readFixCommits(db, repoName, resumeFrom);

  if (rows.length === 0) {
    return { status: 'success', items_processed: 0, bugs_inserted: 0, duration_ms: 0 };
  }

  const state: BugHistoryState = {
    totals: { items_processed: 0, entities_inserted: 0 },
    bugsInserted: 0,
    consecutiveFailures: 0,
    hasPartialFailure: false,
  };

  // ── 3. Process each commit ────────────────────────────────────────────────
  logger.info(`[anytime-memory] bug history incremental: ${rows.length} fix commits to process`);
  let commitProcessed = 0;
  for (const row of rows) {
    commitProcessed += 1;
    if (commitProcessed % PROGRESS_LOG_INTERVAL === 0) {
      logger.info(
        `[anytime-memory] bug history incremental progress: ${commitProcessed}/${rows.length} ` +
          `(bugs_inserted=${state.bugsInserted})`
      );
    }
    if (state.consecutiveFailures >= MAX_CONSECUTIVE_FAILURES) {
      logger.info(`[anytime-memory] runBugHistoryIncremental: quarantine threshold reached`);
      state.hasPartialFailure = true;
      break;
    }

    // 孤児化対策: 一定間隔で event loop に yield し、daemon の SIGTERM/disconnect
    // ハンドラが同期スイープの隙間で割り込めるようにする (graceful shutdown 成立)。
    if (commitProcessed % YIELD_INTERVAL === 0) {
      await new Promise<void>((resolve) => setImmediate(resolve));
    }

    ingestFixCommit({ db, row, repo: { name: repoName, root: repoRoot }, state, logger });
  }

  const finalStatus = state.hasPartialFailure ? 'partial' : 'success';

  return {
    status: finalStatus,
    items_processed: state.totals.items_processed,
    bugs_inserted: state.bugsInserted,
    duration_ms: Date.now() - startMs,
  };
}
