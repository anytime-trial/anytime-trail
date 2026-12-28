import type { IncompleteReason } from '@anytime-markdown/trail-caravan-book/query';

/**
 * 応答の共通メタ（mcp-trail 要件 FR-04・FR-23、提案 K2）。対象は R2（取得）・R3（構造）。
 * 元データの時点（asOf）を持つのは R3 だけで、R2 の meta は不完全性（incomplete）だけを運ぶ。
 * R2 の時点は取り込みの実行の記録から読んでいたが、その記録ごと廃止した。
 *
 * 形の決定（2026-11-29、doctrine judgment 132）: 既存キーを `data` で包まず、末尾に `meta` を足す。
 * 包む案はすべての応答を 1 階層深くし、スキル文書が書く `gate.verdict` などの読み方を陳腐化させるため採らない。
 */

/** asOf の取り元 */
export type AsOfSourceKind = 'code_graph' | 'session_commits';

export type MetaIncompleteReason =
  | IncompleteReason
  /** 元データの時点が読めなかった（DB 不在・未解析）。時点を推測で埋めない */
  | { readonly kind: 'as_of_unavailable'; readonly source: AsOfSourceKind; readonly detail: string };

/** R2 の meta。時点を持たない */
export interface IncompleteOnlyMeta {
  /** 応答が完全でない理由。完全な応答では省く */
  readonly incomplete?: readonly MetaIncompleteReason[];
}

/** R2 の応答に付ける、空の meta（不完全性は整形関数の返す incomplete から寄せる） */
export const NO_AS_OF_META: IncompleteOnlyMeta = {};

export interface ResponseMeta extends IncompleteOnlyMeta {
  /** 元データの時点（UTC の ISO 8601）。読めなければ null で、理由は incomplete に載る */
  readonly asOf: string | null;
  /** asOf を取った元（AsOfSourceKind） */
  readonly asOfSource: string;
}

export type MetaSource =
  | { readonly kind: 'code_graph' }
  | { readonly kind: 'session_commits' };

const CODE_GRAPH: MetaSource = { kind: 'code_graph' };

/** 時点を持つツール（R3）と、その取り元 */
export const META_SOURCES = {
  get_code_dependencies: CODE_GRAPH,
  query_code_graph: CODE_GRAPH,
  find_code_path: CODE_GRAPH,
  get_c4_model: CODE_GRAPH,
  list_elements: CODE_GRAPH,
  list_communities: CODE_GRAPH,
  list_community_nodes: CODE_GRAPH,
  /** 共変更は解析結果でなく、コミット履歴（activity_session_commits）から呼び出し時に計算される */
  get_cochange_partners: { kind: 'session_commits' },
} as const satisfies Record<string, MetaSource>;

export type MetaToolName = keyof typeof META_SOURCES;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isIncompleteList(value: unknown): value is MetaIncompleteReason[] {
  return Array.isArray(value) && value.every((v) => isRecord(v) && typeof v['kind'] === 'string');
}

/**
 * 応答に meta を付ける。オブジェクトは既存キーを残して末尾に meta を足し、
 * 配列は `{ items, meta }` に変える（配列にキーは足せないため）。
 * R2 の整形関数が返した `incomplete` は meta.incomplete へ寄せ、トップレベルからは消す。
 */
export function attachMeta(result: unknown, meta: IncompleteOnlyMeta): Record<string, unknown> {
  if (!isRecord(result)) {
    return Array.isArray(result) ? { items: result, meta } : { value: result, meta };
  }
  const { incomplete: resultIncomplete, ...rest } = result;
  // 想定外の形の incomplete は黙って捨てず、元の位置に残す（申告を失わない）
  const movable = resultIncomplete === undefined || isIncompleteList(resultIncomplete);
  const incomplete = [...(movable && resultIncomplete !== undefined ? resultIncomplete : []), ...(meta.incomplete ?? [])];
  const { incomplete: _dropped, ...baseMeta } = meta;
  return {
    ...(movable ? rest : result),
    meta: incomplete.length > 0 ? { ...baseMeta, incomplete } : baseMeta,
  };
}
