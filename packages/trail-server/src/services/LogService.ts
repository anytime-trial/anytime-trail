import type { CaravanDbConnection, CaravanDbStatement } from '@anytime-markdown/trail-caravan-book';

export type LogLevel = 'debug' | 'info' | 'warn' | 'error';
export type LogSource = 'extension' | 'daemon';

export interface LogEntry {
  timestamp: string;
  level: LogLevel;
  component: string;
  message: string;
  metadata?: unknown;
  stack?: string | null;
}

/** system run に溜まる live ログの総件数上限。超過分を古い順に落とす。 */
const HARD_LIMIT = 1_000_000;

const SYSTEM_RUNS = `SELECT id FROM caravan_pipeline_runs WHERE wave = 'system'`;

export class LogService {
  private readonly insertStmt: CaravanDbStatement;

  constructor(
    private readonly db: CaravanDbConnection,
    private readonly systemRunId: string,
  ) {
    this.insertStmt = this.db.prepare(`
      INSERT INTO caravan_pipeline_run_logs (run_id, timestamp, level, source, component, message, metadata, stack)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?)
    `);
  }

  insertBatch(logs: LogEntry[], source: LogSource): void {
    if (logs.length === 0) return;
    this.db.run('BEGIN');
    try {
      for (const e of logs) {
        this.insertStmt.run(
          this.systemRunId,
          e.timestamp,
          e.level,
          source,
          e.component,
          e.message,
          e.metadata == null ? null : JSON.stringify(e.metadata),
          e.stack ?? null,
        );
      }
      this.db.run('COMMIT');
    } catch (err) {
      this.db.run('ROLLBACK');
      throw err;
    }
  }

  /**
   * live ログ（daemon / 拡張本体の垂れ流し）と、期限切れの run 行を刈り込む。
   *
   * ログの保持ポリシーは `wave = 'system'` の run に限定する。analyzer の run に
   * 紐づく調査用ログは「あとから失敗理由を追う」という本機能の目的そのものなので
   * 消さない。system run は全ログを集約し続けるため、無制限だと caravan-book.db が
   * 肥大化する。system run は daemon の起動ごとに増えるので、現在の systemRunId だけを
   * 対象にすると、再起動前のログが期限の対象から外れて残り続ける。
   */
  cleanup(now: Date = new Date()): void {
    const cutoff = (days: number): string =>
      new Date(now.getTime() - days * 24 * 3600 * 1000).toISOString();

    this.db.run(
      `DELETE FROM caravan_pipeline_run_logs
       WHERE run_id IN (${SYSTEM_RUNS}) AND level = 'debug' AND timestamp < ?`,
      [cutoff(3)],
    );
    this.db.run(
      `DELETE FROM caravan_pipeline_run_logs
       WHERE run_id IN (${SYSTEM_RUNS}) AND level = 'info' AND timestamp < ?`,
      [cutoff(30)],
    );
    this.db.run(
      `DELETE FROM caravan_pipeline_run_logs
       WHERE run_id IN (${SYSTEM_RUNS}) AND level IN ('warn','error') AND timestamp < ?`,
      [cutoff(90)],
    );

    const countStmt = this.db.prepare(
      `SELECT COUNT(*) AS n FROM caravan_pipeline_run_logs WHERE run_id IN (${SYSTEM_RUNS})`,
    );
    let total = 0;
    try {
      const row = countStmt.get();
      total = Number(row?.n ?? 0);
    } finally {
      countStmt.free?.();
    }
    if (total > HARD_LIMIT) {
      this.db.run(
        `DELETE FROM caravan_pipeline_run_logs WHERE id IN (
          SELECT id FROM caravan_pipeline_run_logs WHERE run_id IN (${SYSTEM_RUNS})
          ORDER BY timestamp ASC, id ASC LIMIT ?
        )`,
        [total - HARD_LIMIT],
      );
    }

    // ログを刈った後に run 行を刈る。run_id は ON DELETE CASCADE なので、ログが残る run を
    // 消すと期限内の warn / error まで道連れになる。
    this.db.run(
      `DELETE FROM caravan_pipeline_runs
       WHERE ((status = 'success' AND started_at < ?)
           OR (status IN ('partial','error','skipped') AND started_at < ?))
         AND NOT EXISTS (
           SELECT 1 FROM caravan_pipeline_run_logs l WHERE l.run_id = caravan_pipeline_runs.id
         )`,
      [cutoff(30), cutoff(90)],
    );
  }
}
