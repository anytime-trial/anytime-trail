// Phase 5 S1 (Emergency Protocol): セーフポイントのドメイン型。
// DDL は domain/schema/tables.ts の CREATE_SAFE_POINTS が正本。

export type SafePointSource = 'stop_hook' | 'manual';

export interface SafePoint {
  id: number;
  /** UTC ISO 8601 */
  createdAt: string;
  commitHash: string;
  branch: string;
  worktree: string;
  label: string;
  source: SafePointSource;
  sessionId: string | null;
}

export type SafePointInput = Omit<SafePoint, 'id'>;
