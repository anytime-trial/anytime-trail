/** Supabase の reader 群が共有する、ページ取得・日付・集計キーの処理。 */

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

function getIanaOffsetMs(timeZone: string, at: Date): number {
  const parts = new Intl.DateTimeFormat('en-US', { timeZone, timeZoneName: 'longOffset' }).formatToParts(at);
  const label = parts.find((p) => p.type === 'timeZoneName')?.value ?? 'GMT+00:00';
  const match = /^GMT([+-])(\d{1,2}):(\d{2})$/.exec(label);
  if (!match) return 0;
  const sign = match[1] === '+' ? 1 : -1;
  return sign * (Number(match[2]) * 60 + Number(match[3])) * 60_000;
}

function formatUtcDate(d: Date): string {
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}-${String(d.getUTCDate()).padStart(2, '0')}`;
}

/** 時刻（ミリ秒）を JST の日付（YYYY-MM-DD）にする。 */
export function msToJstDate(ms: number): string {
  return formatUtcDate(new Date(ms + getIanaOffsetMs('Asia/Tokyo', new Date(ms))));
}

/** ISO 8601 の時刻を JST の日付（YYYY-MM-DD）にする。 */
export function toJstDate(isoStr: string): string {
  return msToJstDate(new Date(isoStr).getTime());
}

/** 日付（YYYY-MM-DD）を含む週の月曜日を返す。 */
export function getMonday(dateStr: string): string {
  const [y, m, d] = dateStr.split('-').map(Number);
  const dt = new Date(Date.UTC(y!, m! - 1, d!));
  const diffToMonday = (dt.getUTCDay() + 6) % 7;
  return formatUtcDate(new Date(dt.getTime() - diffToMonday * 86_400_000));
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
