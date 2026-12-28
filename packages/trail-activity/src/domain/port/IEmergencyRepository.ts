import type {
  SafePoint,
  SafePointInput,
} from '../model/emergency';

/**
 * Phase 5 S1: セーフポイントの永続化ポート。
 * 実装は trail-db の TrailDatabase（activity_safe_points テーブル）。
 */
export interface IEmergencyRepository {
  recordSafePoint(input: SafePointInput): void;
  /** created_at 降順。 */
  listSafePoints(limit?: number): SafePoint[];
}
