import type { SupabaseClient } from '@supabase/supabase-js';
import type { AnalyticsData } from '@anytime-markdown/trail-activity/domain';
import { fetchAllPages, toJstDate } from './readerUtils';

interface SessionTimeRow {
  id: string;
  start_time?: string;
  end_time?: string;
}

interface CommitRow {
  committed_at?: string;
  lines_added: number;
  lines_deleted: number;
  files_changed: number;
  is_ai_assisted: number;
}

interface SessionCostRow {
  session_id: string;
  input_tokens: number | null;
  output_tokens: number | null;
  cache_read_tokens: number | null;
  cache_creation_tokens: number | null;
  estimated_cost_usd: number | null;
}

interface DailyEntry {
  sessions: number;
  inputTokens: number;
  outputTokens: number;
  cacheReadTokens: number;
  cacheCreationTokens: number;
  estimatedCostUsd: number;
  commits: number;
  linesAdded: number;
  linesDeleted: number;
}

/** 時刻が属する JST の日の集計行を返す。無ければ 0 で作る。 */
function dailyEntryOf(dailyMap: Map<string, DailyEntry>, isoTime: string): DailyEntry {
  const date = toJstDate(isoTime);
  let entry = dailyMap.get(date);
  if (!entry) {
    entry = { sessions: 0, inputTokens: 0, outputTokens: 0, cacheReadTokens: 0, cacheCreationTokens: 0, estimatedCostUsd: 0, commits: 0, linesAdded: 0, linesDeleted: 0 };
    dailyMap.set(date, entry);
  }
  return entry;
}

function buildDailyMap(
  sessions: readonly SessionTimeRow[],
  commits: readonly CommitRow[],
  costs: readonly SessionCostRow[],
): Map<string, DailyEntry> {
  const dailyMap = new Map<string, DailyEntry>();
  const startBySessionId = new Map<string, string>();
  for (const s of sessions) {
    if (!s.start_time) continue;
    startBySessionId.set(s.id, s.start_time);
    dailyEntryOf(dailyMap, s.start_time).sessions += 1;
  }
  for (const c of commits) {
    if (!c.committed_at) continue;
    const entry = dailyEntryOf(dailyMap, c.committed_at);
    entry.commits += 1;
    entry.linesAdded += c.lines_added;
    entry.linesDeleted += c.lines_deleted;
  }
  for (const c of costs) {
    const start = startBySessionId.get(c.session_id);
    if (!start) continue;
    const entry = dailyEntryOf(dailyMap, start);
    entry.inputTokens += c.input_tokens ?? 0;
    entry.outputTokens += c.output_tokens ?? 0;
    entry.cacheReadTokens += c.cache_read_tokens ?? 0;
    entry.cacheCreationTokens += c.cache_creation_tokens ?? 0;
    entry.estimatedCostUsd += c.estimated_cost_usd ?? 0;
  }
  return dailyMap;
}

function sessionDurationMs(s: SessionTimeRow): number {
  if (!s.start_time || !s.end_time) return 0;
  const duration = new Date(s.end_time).getTime() - new Date(s.start_time).getTime();
  return Number.isFinite(duration) ? duration : 0;
}

function sumBy<T>(rows: readonly T[], pick: (row: T) => number | null): number {
  return rows.reduce((sum, row) => sum + (pick(row) ?? 0), 0);
}

export class AnalyticsReader {
  constructor(private readonly client: SupabaseClient) {}

  async getAnalytics(): Promise<AnalyticsData | null> {
    const { rows: sessions, failed } = await fetchAllPages<SessionTimeRow>((from, to) =>
      this.client.from('trail_sessions').select('id,start_time,end_time').range(from, to),
    );
    if (failed || sessions.length === 0) return null;

    const { rows: allCommits } = await fetchAllPages<CommitRow>((from, to) =>
      this.client
        .from('trail_session_commits')
        .select('committed_at,lines_added,lines_deleted,files_changed,is_ai_assisted')
        .order('committed_at', { ascending: true })
        .range(from, to),
    );

    // Fetch session costs (no date limit — all sessions are synced).
    // trail_messages is limited to 7 days for privacy; trail_session_costs has no such limit
    // and already contains per-session token totals, so use it for the token chart.
    const { rows: costs } = await fetchAllPages<SessionCostRow>((from, to) =>
      this.client
        .from('trail_session_costs')
        .select('session_id,input_tokens,output_tokens,cache_read_tokens,cache_creation_tokens,estimated_cost_usd')
        .range(from, to),
    );

    const dailyMap = buildDailyMap(sessions, allCommits, costs);

    const dailyActivity = [...dailyMap.entries()]
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([date, v]) => ({ date, ...v }));

    // Fetch current total LOC from latest release snapshot
    const { data: locData } = await this.client
      .from('trail_releases')
      .select('total_lines')
      .not('released_at', 'is', null)
      .neq('released_at', '')
      .gt('total_lines', 0)
      .order('released_at', { ascending: false })
      .limit(1);
    const totalLoc = locData?.[0]?.total_lines ?? 0;

    const totals = {
      sessions: sessions.length,
      inputTokens: sumBy(costs, (c) => c.input_tokens),
      outputTokens: sumBy(costs, (c) => c.output_tokens),
      cacheReadTokens: sumBy(costs, (c) => c.cache_read_tokens),
      cacheCreationTokens: sumBy(costs, (c) => c.cache_creation_tokens),
      estimatedCostUsd: sumBy(costs, (c) => c.estimated_cost_usd),
      totalCommits: allCommits.length,
      totalLinesAdded: allCommits.reduce((s, c) => s + c.lines_added, 0),
      totalLinesDeleted: allCommits.reduce((s, c) => s + c.lines_deleted, 0),
      totalFilesChanged: allCommits.reduce((s, c) => s + c.files_changed, 0),
      totalAiAssistedCommits: allCommits.filter((c) => c.is_ai_assisted === 1).length,
      totalSessionDurationMs: sumBy(sessions, sessionDurationMs),
      totalLoc,
      totalRetries: 0,
      totalEdits: 0,
      totalBuildRuns: 0,
      totalBuildFails: 0,
      totalTestRuns: 0,
      totalTestFails: 0,
    };

    return { totals, toolUsage: [], dailyActivity };
  }
}
