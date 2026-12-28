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

// 判断ログの承認の本文（取り込みと同じ解釈）
export { parseApprovalBody } from '../canonical/approvalBody';
export type { ApprovalBody } from '../canonical/approvalBody';

// 計画コンテキスト（U2b）
export { getPlanContext, packPlanContext, collectPlanContext, estimateTokens } from '../retrieve/getPlanContext';
export type { GetPlanContextInput, PlanContextResult, PlanContextSections } from '../retrieve/getPlanContext';
export type { IncompleteReason } from '../retrieve/incomplete';
export { truncationReasons } from '../retrieve/incomplete';
export type { Page } from '../retrieve/page';
export type { SourceKind, SourceRef, CappedSources } from '../retrieve/sourceRef';
export type { Trust } from '../retrieve/trust';

// バグ履歴
export { getBugCausality, getBugCausalityPage } from '../retrieve/getBugCausality';
export type { GetBugCausalityInput, GetBugCausalityResult, BugCausalityCard } from '../retrieve/getBugCausality';
export { listRecurringBugs, DEFAULT_RECURRING_BUGS_LIMIT } from '../retrieve/listRecurringBugs';
export type { RecurringBugGroup, BugFixSummary } from '../retrieve/listRecurringBugs';
export { getBugHistory, getBugHistoryPage } from '../retrieve/getBugHistory';
export type { BugHistoryEntry } from '../retrieve/getBugHistory';

// レビュー
export { listUnaddressedReviewFindings, listUnaddressedReviewFindingsPage } from '../retrieve/listUnaddressedReviewFindings';
export type { UnaddressedReviewFinding } from '../retrieve/listUnaddressedReviewFindings';
export { getReviewHistory, getReviewHistoryPage } from '../retrieve/getReviewHistory';
export { packagePathCondition } from '../retrieve/packagePathSql';
export type { ReviewHistoryEntry, ReviewFindingSummary } from '../retrieve/getReviewHistory';
export { listReviewTargetHints, listReviewTargetHintsPage } from '../retrieve/listReviewTargetHints';
export type { ReviewTargetHint } from '../retrieve/listReviewTargetHints';
