import * as path from 'node:path';

import type { CaravanBookDb } from '../db/connection';
import { runCodeIncremental } from '../pipeline/runCodeIncremental';
import { runBugHistoryIncremental } from '../pipeline/runBugHistoryIncremental';
import { runReviewLinks } from '../pipeline/runReviewLinks';
import { JUDGMENT_LOG_SCOPE, runJudgmentLogIncremental } from '../pipeline/runJudgmentLogIncremental';
import { runDriftDetection } from '../pipeline/runDriftDetection';
import { resolveJudgmentLogTasksDir } from '../ingest/judgment-log/resolveTasksDir';
import { resolveMainWorktreeRoot } from '../ingest/judgment-log/mainWorktreeRoot';
import type { PipelineStatusWriter } from '../status/PipelineStatusWriter';
import type { PipelineLogger } from './types';

/**
 * trail-caravan-book の 1 scope 実行結果。`run*Incremental` の `status` をそのまま伝播し、
 * 失敗時は `error` にメッセージを載せる (scope メソッド自体は throw しない)。
 */
export interface ScopeResult {
  scope: string;
  status: string;
  itemsProcessed: number;
  itemsFailed: number;
  error?: string;
}

/**
 * trail-caravan-book の 5 pipeline scope を 4 ドメインメソッドにグルーピングした実行 API。
 *
 * - `runCode`:         code incremental
 * - `runBugHistory`:   bug history incremental
 * - `runDrift`:        多源 drift detection
 * - `runJudgmentLog`:  判断ログ（log.md）の取り込み（drift の解決・レビュー対処を書くので review / drift の後）
 */
export interface CaravanBookScopeRunner {
  runCode(): Promise<ScopeResult>;
  runBugHistory(): Promise<ScopeResult>;
  runDrift(): Promise<ScopeResult>;
  runJudgmentLog(): Promise<ScopeResult>;
}

export interface CaravanDbSessionDeps {
  /** open 済み trail-caravan-book DB (activity.db を ATTACH 済みであること)。 */
  memDb: CaravanBookDb;
  logger: PipelineLogger;
  /** UI 表示用 status writer。省略時は status を書かない (テスト等)。 */
  statusWriter?: PipelineStatusWriter;
  /** Git working tree ルート (code / bug history / tsconfig 解決に使用)。 */
  gitRoot: string;
  /**
   * 設計書リポジトリのルート (lep.json `sources.docs.root`)。review の取込元を
   * ここから解決する。空・未指定なら `<gitRoot>/docs` へ落とす。
   *
   * 特定ワークスペースの絶対パスを内蔵既定にしない。既定が他リポジトリを指していると、
   * 設定していない環境では取込が恒久的に空振りし、しかも「0 件成功」として通る
   * (2026-08-21 anytime-trade 実測)。
   */
  docsRoot?: string;
}

/**
 * Wave 3 (memory) のライフサイクルで **1 回だけ** open / attach / close する
 * trail-caravan-book DB セッション。全 memory analyzer がこのインスタンスを共有し、
 * 各 scope メソッドを呼ぶ (analyzer ごとに DB を open すると ATTACH 競合・性能劣化)。
 *
 * 各 scope メソッドは `run*Incremental` を呼ぶ薄いラッパで、cursor 管理
 * (`caravan_pipeline_state`) は `run*Incremental` 内に閉じたまま。メソッドは
 * 内部で例外を捕捉し `ScopeResult.status==='error'` を返す (throw しない)。
 * 呼び出し側 (analyzer / runCaravanBookPipeline) が error を見て throw する。
 *
 * 注意: ファイルベースの open / attach / watchdog / backup は {@link openCaravanDbSession}
 * が担う。本クラスは open 済みハンドルを受け取るだけなので、テストは in-memory DB を
 * 直接渡せる。
 */
export class CaravanDbSession implements CaravanBookScopeRunner {
  constructor(private readonly deps: CaravanDbSessionDeps) {}

  private get logger(): PipelineLogger {
    return this.deps.logger;
  }

  private get status(): PipelineStatusWriter | undefined {
    return this.deps.statusWriter;
  }

  private get repoName(): string {
    return path.basename(this.deps.gitRoot);
  }

  /**
   * 判断ログの置き場所 `<docsRoot>/records/tasks`。
   *
   * 優先順は env > lep.json の docsRoot > `<gitRoot>/CLAUDE.md` の `- docsRoot:` 行
   * （spec 31.trail/24 FR-JL-1。anytime-dev-cycle の preflight・agent-core の findTaskRecordsDir と同じ行）>
   * `<gitRoot>/docs`。CLAUDE.md を読むのは、lep.json に docsRoot を書いていない環境でも log.md が
   * 取り込めるようにするため（log.md の置き場所は CLAUDE.md の docsRoot が正）。
   */
  private resolveTasksDir(): string {
    return resolveJudgmentLogTasksDir({
      gitRoot: this.deps.gitRoot,
      docsRoot: this.deps.docsRoot,
      onError: (claudeMd, err) => this.logger.error(`[judgment-log] failed to read docsRoot from ${claudeMd}`, err),
    });
  }

  private save(): void {
    this.deps.memDb.save();
  }

  /** セッションを保存して閉じる。 */
  close(): void {
    this.deps.memDb.save();
    this.deps.memDb.close();
  }

  // ── code ────────────────────────────────────────────────────────────────────
  async runCode(): Promise<ScopeResult> {
    const { memDb } = this.deps;
    this.status?.start('code_incremental');
    try {
      const codeResult = await runCodeIncremental({ db: memDb.db, repoName: this.repoName, logger: this.logger });
      this.status?.finish('code_incremental', codeResult.status, codeResult.items_processed, 0);
      this.save();
      return {
        scope: 'code_incremental',
        status: codeResult.status === 'skipped' ? 'skipped' : 'ok',
        itemsProcessed: codeResult.items_processed,
        itemsFailed: 0,
      };
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      this.status?.finish('code_incremental', 'error', 0, 0, msg);
      return { scope: 'code_incremental', status: 'error', itemsProcessed: 0, itemsFailed: 0, error: msg };
    }
  }

  // ── bug history ─────────────────────────────────────────────────────────────
  async runBugHistory(): Promise<ScopeResult> {
    const { memDb } = this.deps;
    const logger = this.logger;
    this.status?.start('bug_history_incremental');
    try {
      const bugResult = await runBugHistoryIncremental({
        db: memDb.db,
        repoName: this.repoName,
        repoRoot: this.deps.gitRoot,
        logger,
      });
      this.status?.finish('bug_history_incremental', bugResult.status, bugResult.items_processed, 0);
      this.save();
      return { scope: 'bug_history_incremental', status: bugResult.status, itemsProcessed: bugResult.items_processed, itemsFailed: 0 };
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      this.status?.finish('bug_history_incremental', 'error', 0, 0, msg);
      return { scope: 'bug_history_incremental', status: 'error', itemsProcessed: 0, itemsFailed: 0, error: msg };
    }
  }

  // ── drift detection (純 SQL 多源照合) ───────────────────────────────────────
  async runDrift(): Promise<ScopeResult> {
    const { memDb } = this.deps;
    const logger = this.logger;
    this.status?.start('drift_detection');
    try {
      // 対象ファイル実在ゲート用の resolver。この daemon が管理するのは gitRoot の
      // 1 リポジトリだけなので、repoName 一致以外は null（= 実在チェックせず fail-open）。
      const gitRoot = this.deps.gitRoot;
      const repoName = this.repoName;
      const driftResult = await runDriftDetection({
        db: memDb.db,
        logger,
        resolveRepoRoot: (repo) => (repo === repoName ? gitRoot : null),
      });
      // reopen（再発）も処理件数に含める。除くと再発だけの実行が 0 件処理に見える。
      const driftProcessed =
        driftResult.events_inserted + driftResult.events_updated + driftResult.events_reopened;
      this.status?.finish('drift_detection', driftResult.status, driftProcessed, 0);
      this.save();
      return {
        scope: 'drift_detection',
        status: driftResult.status,
        itemsProcessed: driftProcessed,
        itemsFailed: 0,
      };
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      this.status?.finish('drift_detection', 'error', 0, 0, msg);
      return { scope: 'drift_detection', status: 'error', itemsProcessed: 0, itemsFailed: 0, error: msg };
    }
  }

  // ── judgment log (log.md → 判断・指示・drift の解決・レビュー対処・振り返りの訂正) ──────────
  runJudgmentLog(): Promise<ScopeResult> {
    // 取り込みは同期処理。executor 内の例外は reject になり、他の scope と同じ契約を保つ。
    return new Promise((resolve) => resolve(this.ingestJudgmentLog()));
  }

  private ingestJudgmentLog(): ScopeResult {
    const { memDb } = this.deps;
    const tasksDir = this.resolveTasksDir();
    this.status?.start(JUDGMENT_LOG_SCOPE);
    try {
      const result = runJudgmentLogIncremental({
        db: memDb.db,
        tasksDir,
        // worktree の daemon でも main checkout のパスで記録する（読み手 list_open_instructions と同じ正規化）
        workspacePath: resolveMainWorktreeRoot(this.deps.gitRoot),
        logger: this.logger,
      });
      const links = runReviewLinks({ db: memDb.db, logger: this.logger });
      const status = links.failures > 0 && result.status === 'success' ? 'partial' : result.status;
      this.status?.finish(JUDGMENT_LOG_SCOPE, status, result.items_processed, result.items_failed);
      this.save();
      return {
        scope: JUDGMENT_LOG_SCOPE,
        status,
        itemsProcessed: result.items_processed,
        itemsFailed: result.items_failed,
      };
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      this.status?.finish(JUDGMENT_LOG_SCOPE, 'error', 0, 0, msg);
      return { scope: JUDGMENT_LOG_SCOPE, status: 'error', itemsProcessed: 0, itemsFailed: 0, error: msg };
    }
  }
}
