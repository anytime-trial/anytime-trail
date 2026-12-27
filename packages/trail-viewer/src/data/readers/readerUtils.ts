/** Supabase の reader 群が共有する、ページ取得・日付・集計キーの処理。 */
import { floorToBucketStart, toLocalDateString } from '@anytime-markdown/trail-activity/hotspot/bucketing';

const PAGE_SIZE = 1000;

type PageResult = PromiseLike<{ data: unknown; error?: unknown }>;

export interface PagedRows<T> {
  readonly rows: T[];
  /** 途中のページで取得に失敗したか。失敗したときの rows は、それより前のページの分だけになる。 */
  readonly failed: boolean;
}

/** 1 ページ 1000 行の上限を越えて全行を取る。空のページか、1000 行に満たないページで終える。 */
export async function fetchAllPages<T>(page: (from: number, to: number) => PageResult): Promise<PagedRows<T>> {
  const rows: T[] = [];
  for (let offset = 0; ; offset += PAGE_SIZE) {
    const { data, error } = await page(offset, offset + PAGE_SIZE - 1);
    if (error) return { rows, failed: true };
    const batch = (data ?? []) as T[];
    rows.push(...batch);
    if (batch.length < PAGE_SIZE) return { rows, failed: false };
  }
}

/** 時刻（ミリ秒）を JST の日付（YYYY-MM-DD）にする。 */
export function msToJstDate(ms: number): string {
  return toLocalDateString(new Date(ms).toISOString());
}

/** ISO 8601 の時刻を JST の日付（YYYY-MM-DD）にする。 */
export function toJstDate(isoStr: string): string {
  return toLocalDateString(isoStr);
}

/** 日付（YYYY-MM-DD）を含む週の月曜日を返す。 */
export function getMonday(dateStr: string): string {
  return floorToBucketStart(dateStr, '1w');
}

/** MCP のツール名（`mcp__server__tool`）を、サーバー単位の `mcp__server` に揃える。 */
export function normalizeToolName(name: string): string {
  if (!name.startsWith('mcp__')) return name;
  const parts = name.split('__');
  return parts.length >= 3 ? `${parts[0]}__${parts[1]}` : name;
}

export interface UsageTotals {
  count: number;
  tokens: number;
  durationMs: number;
}

/** key の集計に加算する。無ければ 0 から始める。 */
export function addUsage(map: Map<string, UsageTotals>, key: string, delta: Readonly<UsageTotals>): void {
  const cur = map.get(key) ?? { count: 0, tokens: 0, durationMs: 0 };
  cur.count += delta.count;
  cur.tokens += delta.tokens;
  cur.durationMs += delta.durationMs;
  map.set(key, cur);
}

export function increment(map: Map<string, number>, key: string, by = 1): void {
  map.set(key, (map.get(key) ?? 0) + by);
}

export type CommitSubjectColumn = 'commit_message' | 'subject';

/**
 * コミットの全行を取る。件名の列は `commit_message` を先に試し、読めなければ `subject` に切り替える
 * （列名が違う古いスキーマのため）。途中で失敗したら、そこまでの行を返す。
 */
export async function fetchCommitPages<T>(
  page: (column: CommitSubjectColumn, from: number, to: number) => PageResult,
): Promise<T[]> {
  let column: CommitSubjectColumn = 'commit_message';
  const { rows } = await fetchAllPages<T>(async (from, to) => {
    const result = await page(column, from, to);
    if (!result.error || column === 'subject') return result;
    column = 'subject';
    return page(column, from, to);
  });
  return rows;
}
