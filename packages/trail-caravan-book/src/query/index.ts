// DB 読み取り / 取得専用の公開面。
//
// なぜ別 barrel か:
// root の `index.ts` は ingest/pipeline を re-export しており、webpack がこれらを tree-shake できない。
// mcp-trail のような thin client はここ (`/query`) から import することで `retrieve/` `db/` `logger` だけを取り込む。
//
// 含めてよいのは取り込みを引かないモジュール (`retrieve/*` `db/*` `canonical/*` `logger`) のみ。
// pipeline / ingest 由来のシンボルは絶対に re-export しないこと。

// DB / logger
export { openCaravanBookDb } from '../db/connection';
export { attachTrailDbReadOnly } from '../db/attach';
export type { CaravanBookDb, OpenCaravanBookDbOptions } from '../db/connection';
export { noopLogger } from '../logger';
export type { CaravanLogger } from '../logger';

// 計画コンテキスト（U2b）
export { getPlanContext, packPlanContext, collectPlanContext, estimateTokens } from '../retrieve/getPlanContext';
export type { GetPlanContextInput, PlanContextResult, PlanContextSections } from '../retrieve/getPlanContext';
export type { IncompleteReason } from '../retrieve/incomplete';
export { truncationReasons } from '../retrieve/incomplete';
export type { Page } from '../retrieve/page';
export type { SourceKind, SourceRef, CappedSources } from '../retrieve/sourceRef';
export type { Trust } from '../retrieve/trust';

// バグ履歴
export { getBugHistory, getBugHistoryPage } from '../retrieve/getBugHistory';
export type { BugHistoryEntry } from '../retrieve/getBugHistory';

// レビュー
export { listReviewFindings, listReviewFindingsPage } from '../retrieve/listReviewFindings';
export type { ReviewFindingEntry } from '../retrieve/listReviewFindings';
export { packagePathCondition } from '../retrieve/packagePathSql';
