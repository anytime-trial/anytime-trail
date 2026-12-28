import { compareCodeUnits } from '@anytime-markdown/trail-activity/compareCodeUnits';

import type { CaravanDbConnection } from '../db/connection/types';
import { isTrailDbAttached, toIncompleteField, truncateDetail, type IncompleteReason } from './incomplete';
import { type ExpandedTargets, type FileExists, PathHistory } from './pathHistory';
import { capSources, sourceRef, type CappedSources, type SourceRef } from './sourceRef';
import { isTrustExcluded, type Trust } from './trust';
import { findingTrustSql, toTrust, trustExclusionSql } from './trustSql';

/**
 * 計画コンテキストパック（spec memory-core §7.7・proposal 20260809 U2b）。
 *
 * 設計・実装計画の着手時に「対象ファイル群に関わる過去の文脈」（未対処指摘・
 * 再発バグ・共変更）を 1 呼び出し・トークン予算内で返す。
 * 個別ツールの横断呼び出しと応答の往復を 1 回に束ね、予算超過・取得上限で
 * 落とした件数は `truncated` で必ず報告する（silent cap 禁止）。
 */

export interface GetPlanContextInput {
  target_paths: string[];
  /** 応答全体の概算トークン上限（既定 2000。概算は JSON 文字数 / 3・§7.8 と同一定義） */
  token_budget?: number;
  /** 除外する信頼区分（FR-22）。省略時は何も除外しない */
  exclude_trust?: readonly Trust[];
  /**
   * 現在のファイルの実在（ワークスペースからの相対パス）。渡すと、共変更から現存しないファイルを除き、
   * 改名をたどる。対象がどれも実在しなければ、別のリポジトリの履歴とみなして使わない
   */
  fileExists?: FileExists;
}

export interface PlanFinding {
  id: string;
  severity: string;
  excerpt: string;
  target: string;
  /** 出典（FR-20）: 指摘 */
  source: SourceRef;
  /** 信頼区分（FR-22）: 親レビューと抽出経路のうち弱いほう */
  trust: Trust;
}

/** 出典（FR-20）: package × category に集計した修正コミット（新しい順に最大 MAX_SOURCES 件） */
interface PlanRecurringBugBase {
  package: string;
  category: string;
  count: number;
  last_committed_at: string;
  example: string;
  /** 信頼区分（FR-22）: 修正コミットは一次記録 */
  trust: Trust;
}
export type PlanRecurringBug = PlanRecurringBugBase & CappedSources;

/** 出典（FR-20）: 一緒に変わったコミット。commit_files に時刻が無いため並びは新しい順でない */
export type PlanCochangePartner = {
  file_path: string;
  count: number;
  /** 信頼区分（FR-22）: コミットの記録は一次記録 */
  trust: Trust;
} & CappedSources;

export interface PlanContextSections {
  unaddressed_findings: PlanFinding[];
  recurring_bugs: PlanRecurringBug[];
  cochange_partners: PlanCochangePartner[];
}

export interface PlanContextResult extends PlanContextSections {
  truncated: { [section: string]: number };
  /** 現存しないため共変更から除いたファイルの件数。0 件なら省く */
  missing_files_excluded?: number;
  /** 縮退して返した理由（FR-23）。truncated は予算・上限で落とした件数、こちらは取得できなかった理由。完全な応答では省く */
  incomplete?: IncompleteReason[];
}

export const DEFAULT_TOKEN_BUDGET = 2000;
const EXCERPT_MAX_CHARS = 200;
/** 再発とみなす件数。list_recurring_bugs の minCount の既定と揃える */
const MIN_RECURRING_COUNT = 2;
const SECTION_CAPS = {
  unaddressed_findings: 20,
  recurring_bugs: 20,
  cochange_partners: 15,
} as const;

/** §7.8 と同一定義のトークン概算（JSON 文字数 / 3） */
export function estimateTokens(value: unknown): number {
  return Math.ceil(JSON.stringify(value).length / 3);
}

function truncate(text: string, max: number): string {
  return text.length > max ? `${text.slice(0, max)}…` : text;
}

/** LIKE パターンへ埋め込むユーザー入力の % / _ / \ を無効化する（ESCAPE '\\' とペアで使う） */
function escapeLike(text: string): string {
  return text.replace(/[\\%_]/g, (c) => `\\${c}`);
}

/** 取得時の件数上限（SECTION_CAPS）で落とした件数。truncated へ合算する（silent cap 禁止） */
export type SectionCapDrops = Partial<Record<keyof PlanContextSections, number>>;

/**
 * 重要度順（未対処指摘 → 再発バグ → 共変更）に予算へ詰める。
 * 純粋関数 — 収集結果と予算だけで出力が決まる。
 * `capDrops` は収集段の件数上限で既に落ちた分で、予算超過分と合算して報告する。
 */
export function packPlanContext(
  sections: PlanContextSections,
  tokenBudget: number,
  capDrops: SectionCapDrops = {},
): PlanContextResult {
  const order: Array<keyof PlanContextSections> = [
    'unaddressed_findings',
    'recurring_bugs',
    'cochange_partners',
  ];
  const result: PlanContextResult = {
    unaddressed_findings: [],
    recurring_bugs: [],
    cochange_partners: [],
    truncated: {},
  };
  let spent = 0;
  for (const section of order) {
    const items = sections[section];
    let dropped = capDrops[section] ?? 0;
    for (const item of items) {
      const cost = estimateTokens(item);
      if (spent + cost > tokenBudget) {
        dropped += 1;
        continue;
      }
      spent += cost;
      (result[section] as unknown[]).push(item);
    }
    if (dropped > 0) result.truncated[section] = dropped;
  }
  return result;
}

/** path 列と、改名前を含む対象パスとの照合条件（完全一致 or ディレクトリ prefix）。引数は targetParams と対 */
function targetMatch(column: string, targets: ExpandedTargets): string {
  const one = String.raw`${column} LIKE ? ESCAPE '\'`;
  return `(${column} IN (SELECT value FROM json_each(?)) OR ${targets.prefixes.map(() => one).join(' OR ')})`;
}

function targetParams(targets: ExpandedTargets): string[] {
  return [JSON.stringify(targets.exact), ...targets.prefixes.map((p) => `${escapeLike(p)}/%`)];
}

/** 部分一致（指摘 target のような表記ゆれのある列に使う。エスケープ済み） */
function containsMatch(column: string, count: number): string {
  return Array.from({ length: count }, () => String.raw`${column} LIKE ? ESCAPE '\'`).join(' OR ');
}

function containsParams(targetPaths: string[]): string[] {
  return targetPaths.map((p) => `%${escapeLike(p)}%`);
}

function countScalar(db: CaravanDbConnection, sql: string, params: string[]): number {
  const rows = db.exec(sql, params);
  return Number(rows[0]?.values?.[0]?.[0] ?? 0);
}

interface CochangeResult {
  readonly partners: PlanCochangePartner[];
  readonly missingFiles: number;
}

/** 1 リポジトリの改名の履歴と、その改名で広げた対象。別のリポジトリの同名のパスと混ぜない */
interface RepoScope {
  readonly repoId: number;
  readonly history: PathHistory;
  readonly targets: ExpandedTargets;
}

function readRepoScopes(db: CaravanDbConnection, targetPaths: readonly string[], exists?: FileExists): RepoScope[] {
  const rows = db.exec(
    `SELECT DISTINCT repo_id, CASE WHEN instr(file_path, ' => ') > 0 THEN file_path END
       FROM trail.activity_commit_files`,
  );
  const notations = new Map<number, string[]>();
  for (const r of rows[0]?.values ?? []) {
    const repoId = Number(r[0]);
    const list = notations.get(repoId) ?? [];
    if (r[1] !== null) list.push(String(r[1]));
    notations.set(repoId, list);
  }
  return [...notations].map(([repoId, list]) => {
    const history = new PathHistory(list, exists);
    return { repoId, history, targets: history.expandTargets(targetPaths) };
  });
}

/** 共変更の相手を引く（attach 済み trail スキーマ前提）。SQL の失敗は投げ、呼び出し側が section_failed にする */
function collectCochangePartners(
  db: CaravanDbConnection,
  scopes: readonly RepoScope[],
  noteCapDrop: (section: keyof PlanContextSections, total: number, kept: number) => void,
): CochangeResult {
  // 改名前後の行を 1 ファイルへまとめるため、集計は SQL でなくここで行う
  const commitsByFile = new Map<string, Set<string>>();
  const missing = new Set<string>();
  for (const { repoId, history, targets } of scopes) {
    const rows = db.exec(
      `SELECT f2.file_path, f2.commit_hash
         FROM (SELECT DISTINCT f1.commit_hash
                 FROM trail.activity_commit_files f1
                WHERE f1.repo_id = CAST(? AS INTEGER) AND ${targetMatch('f1.file_path', targets)}) t
         JOIN trail.activity_commit_files f2
           ON f2.repo_id = CAST(? AS INTEGER) AND f2.commit_hash = t.commit_hash
        WHERE NOT ${targetMatch('f2.file_path', targets)}`,
      [String(repoId), ...targetParams(targets), String(repoId), ...targetParams(targets)],
    );
    const targetSet = new Set(targets.exact);
    const isTarget = (p: string): boolean => targetSet.has(p) || targets.prefixes.some((t) => p.startsWith(`${t}/`));
    const current = new Map<string, string | null>();
    for (const r of rows[0]?.values ?? []) {
      const recorded = String(r[0]);
      let path = current.get(recorded);
      if (path === undefined) {
        path = history.toCurrent(recorded);
        current.set(recorded, path);
      }
      if (path === null) {
        missing.add(recorded);
        continue;
      }
      if (isTarget(path)) continue;
      const commits = commitsByFile.get(path) ?? new Set<string>();
      commits.add(String(r[1]));
      commitsByFile.set(path, commits);
    }
  }
  const partners = [...commitsByFile]
    .sort(([a, x], [b, y]) => y.size - x.size || compareCodeUnits(a, b))
    .slice(0, SECTION_CAPS.cochange_partners)
    .map(([file_path, commits]) => ({
      file_path,
      count: commits.size,
      trust: 'primary' as const,
      ...capSources([...commits].map((h) => sourceRef('commit', h))),
    }));
  noteCapDrop('cochange_partners', commitsByFile.size, partners.length);
  return { partners, missingFiles: missing.size };
}

/**
 * 共変更（attach 済み trail スキーマ）。未接続なら trail_db_unavailable、接続済みで SQL が失敗したら
 * section_failed を incomplete に載せ、他セクションは返す（計画の補助なので全体は落とさない）。
 * 以前はどちらも区別せずに空にし、何も申告していなかった
 */
function collectCochangeSection(
  db: CaravanDbConnection,
  loaded: LoadedHistory,
  sink: {
    noteCapDrop: (section: keyof PlanContextSections, total: number, kept: number) => void;
    incomplete: IncompleteReason[];
  },
): CochangeResult {
  if (!isTrailDbAttached(db)) {
    sink.incomplete.push({
      kind: 'trail_db_unavailable',
      sections: ['cochange_partners'],
      detail: 'activity.db is not attached',
    });
    return { partners: [], missingFiles: 0 };
  }
  try {
    if (loaded.error !== undefined) throw loaded.error;
    if (loaded.existenceUnchecked) {
      sink.incomplete.push({
        kind: 'existence_unchecked',
        sections: ['cochange_partners'],
        detail: 'none of target_paths exists in the workspace, so partners may no longer exist',
      });
    }
    return collectCochangePartners(db, loaded.scopes, sink.noteCapDrop);
  } catch (err) {
    warnQueryFailure('cochange', err);
    sink.incomplete.push({
      kind: 'section_failed',
      sections: ['cochange_partners'],
      detail: truncateDetail(err instanceof Error ? err.message : String(err)),
    });
    return { partners: [], missingFiles: 0 };
  }
}

function warnQueryFailure(what: string, err: unknown): void {
  // eslint-disable-next-line no-console
  console.warn(
    `[${new Date().toISOString()}] [WARN] getPlanContext: ${what} query failed: ${
      err instanceof Error ? (err.stack ?? err.message) : String(err)
    }`,
  );
}

interface LoadedHistory {
  /** 対応表だけで広げた対象。リポジトリを問わず使える */
  readonly baseTargets: ExpandedTargets;
  readonly scopes: readonly RepoScope[];
  /** 接続済みなのに記録を読めなかった理由 */
  readonly error?: unknown;
  readonly existenceUnchecked: boolean;
}

/** 改名の記録をリポジトリごとに読む。読めなければ対応表だけで追い、呼び出し側が incomplete で申告する */
function loadHistory(db: CaravanDbConnection, targetPaths: readonly string[], fileExists?: FileExists): LoadedHistory {
  // 対象がどれも無ければ別のリポジトリか、消えたファイルの履歴。前者の相手をすべて除かないよう、実在を見ない
  const existenceUnchecked = fileExists !== undefined && !targetPaths.some((p) => fileExists(p));
  const exists = existenceUnchecked ? undefined : fileExists;
  const loaded = { baseTargets: new PathHistory([], exists).expandTargets(targetPaths), scopes: [], existenceUnchecked };
  if (!isTrailDbAttached(db)) return loaded;
  try {
    return { ...loaded, scopes: readRepoScopes(db, targetPaths, exists) };
  } catch (error) {
    return { ...loaded, error };
  }
}

const BUG_COLUMNS = 'package, category, subject_summary, committed_at, commit_sha';

/** 対象に触れた修正コミット（新しい順）。改名で広げた分は、そのリポジトリの不具合に限る（SHA はフォークの間で共有され得るので使わない） */
function readBugFixRows(
  db: CaravanDbConnection,
  loaded: LoadedHistory,
): { readonly rows: unknown[][]; readonly renamesRead: boolean } {
  const touches = (targets: ExpandedTargets): string =>
    `EXISTS (SELECT 1 FROM json_each(caravan_bug_fixes.affected_file_paths_json) je WHERE ${targetMatch('je.value', targets)})`;
  const bySha = new Map<string, unknown[]>();
  const collect = (where: string, params: string[]): void => {
    const rows = db.exec(`SELECT ${BUG_COLUMNS} FROM caravan_bug_fixes WHERE ${where}`, params);
    for (const r of rows[0]?.values ?? []) bySha.set(String(r[4]), [...r]);
  };
  collect(touches(loaded.baseTargets), targetParams(loaded.baseTargets));
  let renamesRead = loaded.error === undefined && isTrailDbAttached(db);
  try {
    for (const { repoId, targets } of loaded.scopes) {
      if (targets.exact.length <= loaded.baseTargets.exact.length) continue;
      collect(
        `${touches(targets)} AND workspace =
           (SELECT repo_name FROM trail.activity_repos WHERE repo_id = CAST(? AS INTEGER))`,
        [...targetParams(targets), String(repoId)],
      );
    }
  } catch (err) {
    // 直接一致した分は信用できるので残し、改名の分が欠けたことを呼び出し側が申告する
    warnQueryFailure('renamed bug', err);
    renamesRead = false;
  }
  const rows = [...bySha.values()].sort((a, b) => compareCodeUnits(String(b[3]), String(a[3])));
  return { rows, renamesRead };
}

export function collectPlanContext(
  db: CaravanDbConnection,
  targetPaths: string[],
  excludeTrust?: readonly Trust[],
  fileExists?: FileExists,
): {
  sections: PlanContextSections;
  capDrops: SectionCapDrops;
  incomplete: IncompleteReason[];
  missingFiles: number;
} {
  const loaded = loadHistory(db, targetPaths, fileExists);
  const incomplete: IncompleteReason[] = [];
  const capDrops: SectionCapDrops = {};
  const noteCapDrop = (section: keyof PlanContextSections, total: number, kept: number) => {
    if (total > kept) capDrops[section] = total - kept;
  };

  // 1. 未対処レビュー指摘（target_file_path は表記ゆれがあるため部分一致・エスケープ済み）
  //    区分は親レビューを引いて決める。除外は件数の上限より前に掛け、落とした件数（capDrops）と食い違わないようにする
  const findingTrustExpr = findingTrustSql('r', 'rf');
  const findingExclusion = trustExclusionSql(findingTrustExpr, excludeTrust);
  const findingFrom = `caravan_review_findings rf LEFT JOIN caravan_reviews r ON r.id = rf.review_id`;
  const findingWhere = `rf.addressed_at IS NULL AND rf.target_file_path IS NOT NULL
        AND (${containsMatch('rf.target_file_path', targetPaths.length)})${findingExclusion.sql}`;
  const findingParams = [...containsParams(targetPaths), ...findingExclusion.params];
  const findingRows = db.exec(
    `SELECT rf.id, rf.severity, rf.finding_text, rf.target_file_path, ${findingTrustExpr}
       FROM ${findingFrom}
      WHERE ${findingWhere}
      ORDER BY CASE rf.severity WHEN 'error' THEN 0 WHEN 'warn' THEN 1 ELSE 2 END, rf.recorded_at DESC
      LIMIT ${SECTION_CAPS.unaddressed_findings}`,
    findingParams,
  );
  const unaddressedFindings: PlanFinding[] = (findingRows[0]?.values ?? []).map((r) => ({
    id: r[0] as string,
    severity: r[1] as string,
    excerpt: truncate(r[2] as string, EXCERPT_MAX_CHARS),
    target: (r[3] as string | null) ?? '',
    source: sourceRef('finding', r[0] as string),
    trust: toTrust(r[4]),
  }));
  noteCapDrop(
    'unaddressed_findings',
    countScalar(db, `SELECT COUNT(*) FROM ${findingFrom} WHERE ${findingWhere}`, findingParams),
    unaddressedFindings.length,
  );

  // 2. 再発バグ（package × category で集計し、2 件以上を再発とする。ファイル照合は完全一致 or dir prefix）
  //    修正コミットは primary。primary を除外したら照会しない
  const primaryExcluded = isTrustExcluded('primary', excludeTrust);
  const bugs = primaryExcluded ? { rows: [], renamesRead: true } : readBugFixRows(db, loaded);
  if (!bugs.renamesRead) {
    incomplete.push({
      kind: 'renames_unavailable',
      sections: ['recurring_bugs'],
      detail: 'bugs recorded under the paths from before a rename may be missing',
    });
  }
  const bugGroups = new Map<string, PlanRecurringBugBase & { refs: SourceRef[] }>();
  for (const r of bugs.rows) {
    const pkg = r[0] as string;
    const category = r[1] as string;
    const key = `${pkg}|${category}`;
    const existing = bugGroups.get(key);
    const ref = sourceRef('commit', r[4] as string);
    if (existing) {
      existing.count += 1;
      existing.refs.push(ref);
    } else {
      bugGroups.set(key, {
        package: pkg,
        category,
        count: 1,
        last_committed_at: r[3] as string,
        example: truncate(r[2] as string, EXCERPT_MAX_CHARS),
        trust: 'primary',
        refs: [ref],
      });
    }
  }
  const recurringGroups = [...bugGroups.values()].filter((g) => g.count >= MIN_RECURRING_COUNT);
  const recurringBugs: PlanRecurringBug[] = recurringGroups
    .sort((a, b) => b.count - a.count)
    .slice(0, SECTION_CAPS.recurring_bugs)
    .map(({ refs, ...group }) => ({ ...group, ...capSources(refs) }));
  noteCapDrop('recurring_bugs', recurringGroups.length, recurringBugs.length);

  // 3. 共変更（縮退時の申告は collectCochangeSection）
  // 共変更はコミットの記録だけで決まる primary。除外したら照会せず、未接続の申告も要らない
  const cochange: CochangeResult = primaryExcluded
    ? { partners: [], missingFiles: 0 }
    : collectCochangeSection(db, loaded, { noteCapDrop, incomplete });

  return {
    sections: {
      unaddressed_findings: unaddressedFindings,
      recurring_bugs: recurringBugs,
      cochange_partners: cochange.partners,
    },
    capDrops,
    incomplete,
    missingFiles: cochange.missingFiles,
  };
}

export function getPlanContext(db: CaravanDbConnection, input: GetPlanContextInput): PlanContextResult {
  if (input.target_paths.length === 0) {
    return {
      unaddressed_findings: [],
      recurring_bugs: [],
      cochange_partners: [],
      truncated: {},
    };
  }
  const { sections, capDrops, incomplete, missingFiles } = collectPlanContext(
    db,
    input.target_paths,
    input.exclude_trust,
    input.fileExists,
  );
  const packed = packPlanContext(sections, input.token_budget ?? DEFAULT_TOKEN_BUDGET, capDrops);
  const incompleteField = toIncompleteField(incomplete);
  return {
    ...packed,
    ...(missingFiles > 0 ? { missing_files_excluded: missingFiles } : {}),
    ...(incompleteField ? { incomplete: incompleteField } : {}),
  };
}
