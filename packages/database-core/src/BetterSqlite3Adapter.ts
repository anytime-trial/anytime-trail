import type Database from 'better-sqlite3';
import type { DatabaseAdapter } from './DatabaseAdapter';
import type {
  ColumnInfo,
  DatabaseCapabilities,
  ForeignKeyInfo,
  OpenMode,
  QueryResult,
  SchemaInfo,
  TableInfo,
} from './types';
import { quoteIdentifier } from './identifier';
import { isMutationSql, isTransactionControlSql } from './sqlMutationCheck';
import { analyzeSqlStatement } from './sqlStatement';

export interface BetterSqlite3AdapterOptions {
  readonly filePath: string;
  readonly openMode: OpenMode;
  /**
   * better-sqlite3 の native binary (.node) への絶対パス。
   * 指定すると bindings パッケージの探索を回避する (Node 24 で stack trace 互換性
   * の問題があるため、VS Code 拡張のような bundled 環境では明示推奨)。
   */
  readonly nativeBinding?: string;
}

export class BetterSqlite3Adapter implements DatabaseAdapter {
  readonly id = 'sqlite-better' as const;
  readonly displayName: string;
  readonly capabilities: DatabaseCapabilities;
  private readonly db: Database.Database;

  constructor(opts: BetterSqlite3AdapterOptions) {
    this.displayName = `SQLite (${opts.filePath})`;
    const readonly = opts.openMode === 'readonly';
    // 遅延 require: VS Code 拡張のように bundle された環境では、
    // モジュール先頭で static import すると require 解決パスが不安定になるため
    // コンストラクタ内で require する
    // eslint-disable-next-line @typescript-eslint/no-require-imports, @typescript-eslint/no-var-requires
    const DatabaseCtor = require('better-sqlite3') as typeof Database;
    this.db = new DatabaseCtor(opts.filePath, {
      readonly,
      fileMustExist: true,
      ...(opts.nativeBinding ? { nativeBinding: opts.nativeBinding } : {}),
    });
    this.capabilities = {
      readOnly: readonly,
      canTransactionalSave: !readonly,
      canExportBytes: false,
    };
    // 開いた時点では journal_mode の変更もトランザクションの開始もしない。
    // 閲覧しているだけで他プロセス（デーモン等）の書き込みを SQLITE_BUSY にしたり、
    // 他人の DB を WAL へ変換して -wal / -shm を残したりしないため。
    // 書き込みロックは最初の変更文で取り、save / revert で手放す。
  }

  /**
   * 未保存の変更を溜めるトランザクションを、まだ無ければ開始する。
   * @returns この呼び出しで開始したなら true
   */
  private ensureWriteTransaction(): boolean {
    if (this.db.inTransaction) return false;
    this.db.exec('BEGIN IMMEDIATE TRANSACTION');
    return true;
  }

  async listSchema(): Promise<SchemaInfo> {
    const masterRows = this.db
      .prepare(
        "SELECT name, type FROM sqlite_master WHERE type IN ('table','view') AND name NOT LIKE 'sqlite_%' ORDER BY type, name",
      )
      .all() as ReadonlyArray<{ name: string; type: string }>;

    const tables: TableInfo[] = [];
    const views: TableInfo[] = [];

    // テーブル名は束縛パラメータで渡す。名前に使える文字を絞らないので、
    // ハイフンや非 ASCII を含むテーブルが 1 つあっても一覧全体は失敗しない。
    const tableInfo = this.db.prepare('SELECT name, type, "notnull", pk FROM pragma_table_info(?)');
    const foreignKeyList = this.db.prepare(
      'SELECT id, seq, "table", "from", "to" FROM pragma_foreign_key_list(?)',
    );

    for (const r of masterRows) {
      const colRows = tableInfo.all(r.name) as ReadonlyArray<{
        name: string;
        type: string;
        notnull: number;
        pk: number;
      }>;
      const columns: ColumnInfo[] = colRows.map((c) => ({
        name: c.name,
        type: c.type,
        notNull: c.notnull === 1,
        // pk は「PK の中の順番 (1=最初, 2=2 番目...)」。0 は PK ではないことを示すので、
        // 複合 PK にも対応するため > 0 で判定する。
        primaryKey: c.pk > 0,
      }));
      let foreignKeys: ForeignKeyInfo[] | undefined;
      if (r.type === 'table') {
        const fkRows = foreignKeyList.all(r.name) as ReadonlyArray<{
          id: number;
          seq: number;
          table: string;
          from: string;
          to: string | null;
        }>;
        if (fkRows.length > 0) {
          // 複合 FK の場合 id ごとに seq=0,1,... の複数行が返る。
          // ER 図表示では各 FK を 1 本の代表線として扱うため、id ごとに最後の seq
          // (通常 element/id 系カラム) を採用する。
          const grouped = new Map<number, ForeignKeyInfo>();
          for (const fk of fkRows) {
            grouped.set(fk.id, {
              fromColumn: fk.from,
              toTable: fk.table,
              toColumn: fk.to ?? '',
            });
          }
          foreignKeys = [...grouped.values()];
        }
      }
      const info: TableInfo = foreignKeys
        ? { name: r.name, columns, foreignKeys }
        : { name: r.name, columns };
      if (r.type === 'table') tables.push(info);
      else views.push(info);
    }

    return { tables, views };
  }

  async selectRows(p: {
    table: string;
    limit: number;
    offset: number;
  }): Promise<QueryResult> {
    const quoted = quoteIdentifier(p.table);
    const start = performance.now();
    const stmt = this.db.prepare(`SELECT * FROM ${quoted} LIMIT ? OFFSET ?`);
    const rowsRaw = stmt.all(p.limit, p.offset) as ReadonlyArray<Record<string, unknown>>;
    const columns = stmt.columns().map((c) => c.name);
    const rows = rowsRaw.map((r) => columns.map((c) => formatCell(r[c])));
    return {
      columns,
      rows,
      executionTimeMs: performance.now() - start,
      isMutation: false,
    };
  }

  async countRows(table: string): Promise<number> {
    const quoted = quoteIdentifier(table);
    const row = this.db.prepare(`SELECT COUNT(*) AS n FROM ${quoted}`).get() as { n: number };
    return row.n;
  }

  /** 実行してはいけない文（トランザクション制御文、読み取り専用での書き込み）なら投げる。 */
  private assertExecutable(sql: string): void {
    if (isTransactionControlSql(sql)) {
      // 利用者が COMMIT / ROLLBACK を直接打つと、未保存の変更を溜めるトランザクションが
      // 保存・取り消しの操作を経ずに閉じ、エディタの未保存表示と実態がずれる。
      throw new Error(
        'transaction control statements (BEGIN / COMMIT / ROLLBACK / SAVEPOINT / RELEASE) are not supported; use Save or Revert instead',
      );
    }
    if (this.capabilities.readOnly && isMutationSql(sql)) {
      throw new Error('database is opened in read-only mode');
    }
  }

  async executeSql(sql: string): Promise<QueryResult> {
    this.assertExecutable(sql);

    const start = performance.now();
    const stmt = this.db.prepare(sql);
    const isWrite = isWriteStatement(stmt, sql);
    if (isWrite && this.capabilities.readOnly) {
      throw new Error('database is opened in read-only mode');
    }

    const hadTransaction = this.db.inTransaction;
    const startedTransaction = isWrite && this.ensureWriteTransaction();
    try {
      const result = runStatement(stmt, start, isWrite);
      if ((hadTransaction || startedTransaction) && !this.db.inTransaction) {
        // 制御文は拒否しているので通常は起きない。起きたら黙って進めず、状態のずれを知らせる。
        throw new Error('the statement ended the transaction that holds unsaved changes');
      }
      return result;
    } catch (e) {
      if (hadTransaction && !this.db.inTransaction) {
        // `INSERT OR ROLLBACK` の制約違反やトリガの RAISE(ROLLBACK) では、SQLite が
        // トランザクション全体を取り消す。先行する未保存の変更も消えたことを知らせないと、
        // 利用者は保存できたと誤認する。
        const reason = e instanceof Error ? e.message : String(e);
        throw new Error(
          `${reason} (the statement rolled back the transaction, so earlier unsaved changes were discarded as well)`,
        );
      }
      // この文のために取った書き込みロックを、失敗したまま持ち続けない。
      if (startedTransaction && this.db.inTransaction) this.db.exec('ROLLBACK');
      throw e;
    }
  }

  /** 未保存の変更（開いたままのトランザクション）があるか。 */
  get hasUncommittedChanges(): boolean {
    return this.db.inTransaction;
  }

  /** 未保存の変更を DB ファイルへ確定（COMMIT）し、書き込みロックを手放す。 */
  async save(): Promise<void> {
    if (!this.db.inTransaction) return;
    this.db.exec('COMMIT');
  }

  /** 未保存の変更を破棄（ROLLBACK）し、書き込みロックを手放す。 */
  async revert(): Promise<void> {
    if (!this.db.inTransaction) return;
    this.db.exec('ROLLBACK');
  }

  async dispose(): Promise<void> {
    if (this.db.inTransaction) {
      this.db.exec('ROLLBACK');
    }
    this.db.close();
  }
}

/**
 * 文が DB を変更するかを返す。
 *
 * 出所は SQLite の判定（stmt.readonly）である。先頭語では `INSERT ... RETURNING` や
 * `PRAGMA user_version = n` を取りこぼす。ただし SQLite は、変更しない次の 2 つも
 * 「読み取り専用でない」と報告するので除く。除かないと、参照しただけで書き込みロックを取る。
 * - EXPLAIN 付きの文: 接頭辞を除いた文と同じ値が返るが、実行はされない
 * - 値を渡さない PRAGMA（`PRAGMA journal_mode` など）: 参照だけである
 */
function isWriteStatement(stmt: Database.Statement, sql: string): boolean {
  if (stmt.readonly) return false;
  const info = analyzeSqlStatement(sql);
  if (info.explain) return false;
  return !(info.keyword === 'PRAGMA' && !info.hasAssignmentOrCall);
}

function runStatement(stmt: Database.Statement, start: number, isWrite: boolean): QueryResult {
  if (stmt.reader) {
    const rowsRaw = stmt.all() as ReadonlyArray<Record<string, unknown>>;
    const columns = stmt.columns().map((col) => col.name);
    const rows = rowsRaw.map((r) => columns.map((col) => formatCell(r[col])));
    return { columns, rows, executionTimeMs: performance.now() - start, isMutation: isWrite };
  }
  const result = stmt.run();
  return {
    columns: [],
    rows: [],
    rowsAffected: result.changes,
    executionTimeMs: performance.now() - start,
    isMutation: isWrite,
  };
}

function formatCell(v: unknown): string {
  if (v === null || v === undefined) return '';
  if (typeof v === 'object') return v instanceof Uint8Array ? `<BLOB:${v.byteLength}b>` : JSON.stringify(v);
  return String(v as string | number | bigint | boolean);
}
