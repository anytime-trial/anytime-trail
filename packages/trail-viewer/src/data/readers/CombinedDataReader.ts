import { addUsage, fetchAllPages, getMonday, increment, msToJstDate, normalizeToolName, toJstDate, type UsageTotals } from './readerUtils';
import type { SupabaseClient } from '@supabase/supabase-js';
import type {
  CombinedData,
  CombinedPeriodMode,
  CombinedRangeDays,
  ToolMetrics,
  CommitBaselineSummary,
  CommitPrefixBaseline,
} from '../../domain/parser/types';
import { findDuplicateUsageRows, tokensPerToolCall } from '@anytime-markdown/trail-activity/domain/metrics';
import { extractCommitPrefix } from '@anytime-markdown/trail-activity/domain/model/commitPrefix';

const REGRESSION_FIX_RE = /^fix\([^)]*regression[^)]*\)/i;

function aggregateCommitBaseline(
  rows: ReadonlyArray<{ subject: string; linesAdded: number; linesDeleted: number }>,
): CommitBaselineSummary {
  const prefixMap = new Map<string, { count: number; linesAdded: number; linesDeleted: number }>();
  let totalCount = 0;
  let regressionCount = 0;
  for (const r of rows) {
    const prefix = extractCommitPrefix(r.subject);
    const cur = prefixMap.get(prefix) ?? { count: 0, linesAdded: 0, linesDeleted: 0 };
    cur.count += 1;
    cur.linesAdded += r.linesAdded;
    cur.linesDeleted += r.linesDeleted;
    prefixMap.set(prefix, cur);
    totalCount += 1;
    if (REGRESSION_FIX_RE.test(r.subject)) regressionCount += 1;
  }
  const perPrefix: CommitPrefixBaseline[] = [...prefixMap.entries()].map(([prefix, v]) => ({
    prefix, count: v.count, linesAdded: v.linesAdded, linesDeleted: v.linesDeleted,
  }));
  return { perPrefix, totalCount, regressionCount };
}

interface ActivityTotals {
  totalRetries: number;
  totalEdits: number;
  totalBuildRuns: number;
  totalBuildFails: number;
  totalTestRuns: number;
  totalTestFails: number;
}

function emptyActivityTotals(): ActivityTotals {
  return { totalRetries: 0, totalEdits: 0, totalBuildRuns: 0, totalBuildFails: 0, totalTestRuns: 0, totalTestFails: 0 };
}

/** ツール名からの近似で、編集・再試行・ビルド・テストの回数を数える。 */
function countToolCall(totals: ActivityTotals, call: { name?: string; error?: boolean }): void {
  const name = call.name ?? '';
  const lower = name.toLowerCase();
  if (name === 'Retry') totals.totalRetries++;
  if (name === 'Edit' || name === 'Write') totals.totalEdits++;
  if (lower.includes('build')) {
    totals.totalBuildRuns++;
    if (call.error) totals.totalBuildFails++;
  }
  if (lower.includes('test')) {
    totals.totalTestRuns++;
    if (call.error) totals.totalTestFails++;
  }
}

function countToolCalls(rows: readonly { tool_calls: string | null }[], sessionId: string): ActivityTotals {
  const totals = emptyActivityTotals();
  for (const row of rows) {
    if (!row.tool_calls) continue;
    try {
      const calls = JSON.parse(row.tool_calls) as readonly { name?: string; error?: boolean }[];
      for (const call of calls) countToolCall(totals, call);
    } catch (parseError) {
      console.warn('CombinedDataReader.getSessionToolMetrics: failed to parse tool_calls', {
        context: { sessionId, length: row.tool_calls.length },
        error: parseError instanceof Error
          ? { message: parseError.message, stack: parseError.stack }
          : { value: String(parseError) },
      });
    }
  }
  return totals;
}

interface SessionToolCallRow {
  message_uuid: string;
  turn_index: number;
  tool_name: string;
  skill_name: string | null;
  is_error: number;
  turn_exec_ms: number | null;
  model: string | null;
}

/** キー（ツール・スキル）別の利用集計。ターンの実行時間は、ターン内のツール数で等分する。 */
function aggregateToolUsage(
  rows: readonly SessionToolCallRow[],
  keyOf: (row: SessionToolCallRow) => string | null,
  tokensByMessage: ReadonlyMap<string, number>,
  turnToolCount: ReadonlyMap<number, number>,
): [string, UsageTotals][] {
  const agg = new Map<string, UsageTotals>();
  for (const r of rows) {
    const key = keyOf(r);
    if (!key) continue;
    addUsage(agg, key, {
      count: 1,
      tokens: tokensByMessage.get(r.message_uuid) ?? 0,
      durationMs: Math.round((r.turn_exec_ms ?? 0) / (turnToolCount.get(r.turn_index) ?? 1)),
    });
  }
  return [...agg.entries()].sort(([, a], [, b]) => b.count - a.count);
}

interface ModelMessageRow {
  uuid: string;
  request_id: string | null;
  model: string | null;
  input_tokens: number | null;
  output_tokens: number | null;
  cache_read_tokens: number | null;
  cache_creation_tokens: number | null;
}

/** モデル別の利用集計。count / tokens は assistant メッセージから、durationMs は turn_exec_ms からターン単位で求める。 */
function aggregateModelUsage(
  messages: readonly ModelMessageRow[],
  toolCalls: readonly SessionToolCallRow[],
): [string, UsageTotals][] {
  const usageDuplicates = findDuplicateUsageRows(messages.map((m) => ({
    uuid: m.uuid,
    requestId: m.request_id,
    inputTokens: m.input_tokens ?? 0,
    outputTokens: m.output_tokens ?? 0,
    cacheReadTokens: m.cache_read_tokens ?? 0,
    cacheCreationTokens: m.cache_creation_tokens ?? 0,
    hasSkill: false,
  })));
  const agg = new Map<string, UsageTotals>();
  for (const m of messages) {
    if (!m.model) continue;
    const tokens = usageDuplicates.has(m.uuid) ? 0 : (m.input_tokens ?? 0) + (m.output_tokens ?? 0);
    addUsage(agg, m.model, { count: 1, tokens, durationMs: 0 });
  }
  // turn_exec_ms はターン内全行で同一値。turn_index 単位で一度だけ加算する。
  const turnSeen = new Set<number>();
  for (const r of toolCalls) {
    if (turnSeen.has(r.turn_index)) continue;
    turnSeen.add(r.turn_index);
    const usage = r.model ? agg.get(r.model) : undefined;
    if (usage) usage.durationMs += r.turn_exec_ms ?? 0;
  }
  return [...agg.entries()].sort(([, a], [, b]) => b.count - a.count);
}

const BUILD_RE = /npm run build|npx tsc|\btsc\b|webpack|vite build|esbuild|rollup/;
const TEST_RE = /jest|vitest|npm run test|npm test/;

interface DayToolCallRow {
  session_id: string;
  tool_name: string;
  file_path: string | null;
  command: string | null;
  is_error: number;
}

function countCommand(totals: ActivityTotals, command: string, isError: boolean): void {
  if (BUILD_RE.test(command)) {
    totals.totalBuildRuns++;
    if (isError) totals.totalBuildFails++;
  } else if (TEST_RE.test(command)) {
    totals.totalTestRuns++;
    if (isError) totals.totalTestFails++;
  }
}

/** 1 日分のツール呼び出しから回数を数える。同じセッションで同じファイルを 2 回以上編集した分を再試行とみなす。 */
function countDayToolCalls(rows: readonly DayToolCallRow[]): { totals: ActivityTotals; errors: Map<string, number> } {
  const totals = emptyActivityTotals();
  const errors = new Map<string, number>();
  const editsByFile = new Map<string, number>();
  for (const r of rows) {
    if (r.is_error) increment(errors, normalizeToolName(r.tool_name));
    if (r.tool_name === 'Edit' || r.tool_name === 'Write') {
      totals.totalEdits++;
      if (r.file_path) increment(editsByFile, `${r.session_id}:${r.file_path}`);
    } else if (r.tool_name === 'Bash' && r.command) {
      countCommand(totals, r.command, Boolean(r.is_error));
    }
  }
  for (const count of editsByFile.values()) totals.totalRetries += count - 1;
  return { totals, errors };
}

interface DailyCountRow {
  date: string;
  kind: string;
  key: string;
  count: number;
  tokens: number;
  duration_ms: number;
}

/** 日次集計の行を、期間とキーの組でまとめる。 */
function aggregateDailyCounts(rows: readonly DailyCountRow[], periodKey: (date: string) => string): {
  skillMap: Map<string, number>;
  toolDcMap: Map<string, UsageTotals>;
  modelDcMap: Map<string, UsageTotals>;
} {
  // skill / model: key = `${period}::${name}`
  const skillMap = new Map<string, number>();
  // tool: key = `${period}|${toolName}`
  const toolDcMap = new Map<string, UsageTotals>();
  const modelDcMap = new Map<string, UsageTotals>();
  for (const r of rows) {
    const p = periodKey(r.date);
    const usage = { count: r.count, tokens: r.tokens ?? 0, durationMs: r.duration_ms ?? 0 };
    if (r.kind === 'skill') increment(skillMap, `${p}::${r.key}`, r.count);
    else if (r.kind === 'tool') addUsage(toolDcMap, `${p}|${normalizeToolName(r.key)}`, usage);
    else if (r.kind === 'model') addUsage(modelDcMap, `${p}::${r.key}`, usage);
  }
  return { skillMap, toolDcMap, modelDcMap };
}

export class CombinedDataReader {
  constructor(private readonly client: SupabaseClient) {}

  async getSessionToolMetrics(sessionId: string): Promise<ToolMetrics | null> {
    const { data, error } = await this.client
      .from('trail_messages')
      .select('tool_calls')
      .eq('session_id', sessionId)
      .not('tool_calls', 'is', null);
    if (error) return null;

    const totals = countToolCalls((data ?? []) as { tool_calls: string | null }[], sessionId);

    // ツール別利用統計を activity_message_tool_calls + messages から集計
    const { data: tcData } = await this.client
      .from('trail_message_tool_calls')
      .select('message_uuid, turn_index, tool_name, skill_name, is_error, turn_exec_ms, model')
      .eq('session_id', sessionId);
    const tcRows = (tcData ?? []) as SessionToolCallRow[];

    const toolMessages = await this.fetchToolMessages([...new Set(tcRows.map((r) => r.message_uuid))]);
    const toolTokens = tokensPerToolCall(tcRows.map((r) => r.message_uuid), toolMessages);
    const skillTokens = tokensPerToolCall(tcRows.filter((r) => r.skill_name).map((r) => r.message_uuid), toolMessages);
    // ターン内ツール数
    const turnToolCount = new Map<number, number>();
    for (const r of tcRows) turnToolCount.set(r.turn_index, (turnToolCount.get(r.turn_index) ?? 0) + 1);

    const toolUsage = aggregateToolUsage(tcRows, (r) => normalizeToolName(r.tool_name), toolTokens, turnToolCount)
      .map(([tool, e]) => ({ tool, ...e }));
    const skillUsage = aggregateToolUsage(tcRows, (r) => r.skill_name, skillTokens, turnToolCount)
      .map(([skill, e]) => ({ skill, ...e }));

    // ツール別エラー回数（MCP 正規化）
    const errorAgg = new Map<string, number>();
    for (const r of tcRows) {
      if (r.is_error) increment(errorAgg, normalizeToolName(r.tool_name));
    }
    const errorsByTool = [...errorAgg.entries()]
      .sort(([, a], [, b]) => b - a)
      .map(([tool, count]) => ({ tool, count }));

    const { data: modelMsgData } = await this.client
      .from('trail_messages')
      .select('uuid, request_id, model, input_tokens, output_tokens, cache_read_tokens, cache_creation_tokens')
      .eq('session_id', sessionId)
      .eq('type', 'assistant')
      .not('model', 'is', null);
    const modelUsage = aggregateModelUsage((modelMsgData ?? []) as ModelMessageRow[], tcRows)
      .map(([model, e]) => ({ model, ...e }));

    return { ...totals, toolUsage, skillUsage, errorsByTool, modelUsage };
  }

  private async fetchToolMessages(
    uuids: readonly string[],
  ): Promise<{ uuid: string; requestId: string | null; tokens: number }[]> {
    const messages: { uuid: string; requestId: string | null; tokens: number }[] = [];
    for (let i = 0; i < uuids.length; i += 1000) {
      const { data } = await this.client
        .from('trail_messages')
        .select('uuid, request_id, input_tokens, output_tokens')
        .in('uuid', uuids.slice(i, i + 1000));
      for (const m of (data ?? []) as { uuid: string; request_id: string | null; input_tokens: number; output_tokens: number }[]) {
        messages.push({ uuid: m.uuid, requestId: m.request_id, tokens: (m.input_tokens ?? 0) + (m.output_tokens ?? 0) });
      }
    }
    return messages;
  }

  /** セッション 200 件ずつに分けて、ツール呼び出しの行を全ページ取る。 */
  private async fetchToolCallsBySession<T>(
    sessionIds: readonly string[],
    columns: string,
    onlyErrors = false,
  ): Promise<T[]> {
    const rows: T[] = [];
    const BATCH = 200;
    for (let i = 0; i < sessionIds.length; i += BATCH) {
      const batch = sessionIds.slice(i, i + BATCH);
      const { rows: batchRows } = await fetchAllPages<T>((from, to) => {
        const query = this.client.from('trail_message_tool_calls').select(columns).in('session_id', batch);
        return (onlyErrors ? query.eq('is_error', 1) : query).range(from, to);
      });
      rows.push(...batchRows);
    }
    return rows;
  }

  async getDayToolMetrics(date: string): Promise<ToolMetrics | null> {
    // Convert JST date to UTC range for trail_sessions.start_time (UTC ISO 8601)
    const jstDayStartUtc = new Date(`${date}T00:00:00+09:00`).toISOString();
    const jstDayEndUtc = new Date(`${date}T23:59:59.999+09:00`).toISOString();

    const [dailyResult, sessionResult] = await Promise.all([
      this.client
        .from('trail_daily_counts')
        .select('kind,key,count,tokens,duration_ms')
        .eq('date', date)
        .in('kind', ['tool', 'skill', 'model']),
      this.client
        .from('trail_sessions')
        .select('id')
        .gte('start_time', jstDayStartUtc)
        .lte('start_time', jstDayEndUtc),
    ]);

    if (dailyResult.error || !dailyResult.data) return null;

    const usageByKind = new Map<string, Map<string, UsageTotals>>([
      ['tool', new Map()],
      ['skill', new Map()],
      ['model', new Map()],
    ]);
    for (const r of dailyResult.data as Omit<DailyCountRow, 'date'>[]) {
      const usage = usageByKind.get(r.kind);
      if (usage) addUsage(usage, r.key, { count: r.count, tokens: r.tokens, durationMs: r.duration_ms });
    }
    const usageOf = (kind: 'tool' | 'skill' | 'model'): [string, UsageTotals][] =>
      [...usageByKind.get(kind)!.entries()].sort(([, a], [, b]) => b.count - a.count);

    // Compute retry/build/test metrics from activity_message_tool_calls for the day's sessions
    const sessionIds = (sessionResult.data ?? []).map((s: { id: string }) => s.id);
    const dayRows = await this.fetchToolCallsBySession<DayToolCallRow>(sessionIds, 'session_id,tool_name,file_path,command,is_error');
    const { totals, errors } = countDayToolCalls(dayRows);

    return {
      ...totals,
      toolUsage: usageOf('tool').map(([tool, e]) => ({ tool, ...e })),
      skillUsage: usageOf('skill').map(([skill, e]) => ({ skill, ...e })),
      errorsByTool: [...errors.entries()].map(([tool, count]) => ({ tool, count })).sort((a, b) => b.count - a.count),
      modelUsage: usageOf('model').map(([model, e]) => ({ model, ...e })),
    };
  }

  async getCombinedData(period: CombinedPeriodMode, rangeDays: CombinedRangeDays): Promise<CombinedData | null> {
    try {
      // activity_daily_counts の date は JST (YYYY-MM-DD)。
      // cutoff も JST 日付文字列で比較する。
      const cutoffMs = Date.now() - rangeDays * 86_400_000;
      const cutoffIso = new Date(cutoffMs).toISOString();
      const cutoffDate = msToJstDate(cutoffMs);

      type SessionRow = { id: string; source: string | null; start_time?: string | null; repo_name?: string | null };
      type CostRow = { session_id: string; input_tokens: number | null; output_tokens: number | null; cache_read_tokens: number | null; cache_creation_tokens: number | null; estimated_cost_usd: number | null };
      type CommitChartRow = {
        session_id: string;
        repo_name: string | null;
        commit_hash: string;
        commit_message?: string | null;
        subject?: string | null;
        committed_at: string;
        lines_added: number | null;
        lines_deleted: number | null;
      };

      const fetchDailyCounts = async (): Promise<DailyCountRow[]> =>
        (await fetchAllPages<DailyCountRow>((from, to) =>
          this.client
            .from('trail_daily_counts')
            .select('date,kind,key,count,tokens,duration_ms')
            .in('kind', ['skill', 'tool', 'model'])
            .gte('date', cutoffDate)
            .range(from, to),
        )).rows;
      const fetchSessions = async (): Promise<SessionRow[]> =>
        (await fetchAllPages<SessionRow & { repo?: { repo_name: string } | null }>((from, to) =>
          this.client
            .from('trail_sessions')
            .select('id,source,start_time,repo:trail_repos!repo_id(repo_name)')
            .gte('start_time', cutoffIso)
            .range(from, to),
        )).rows.map((r) => ({ ...r, repo_name: r.repo?.repo_name ?? null }));
      const fetchSessionCosts = async (): Promise<CostRow[]> =>
        (await fetchAllPages<CostRow>((from, to) =>
          this.client
            .from('trail_session_costs')
            .select('session_id,input_tokens,output_tokens,cache_read_tokens,cache_creation_tokens,estimated_cost_usd')
            .range(from, to),
        )).rows;
      // cutoff より前の commit を category 別に集計するための baseline fetcher (累積モード用)。
      // commit_message + lines_added + lines_deleted のみ取得し、JS 側で commit_hash の DISTINCT と
      // prefix 集計を行う。
      const fetchBaselineCommits = async (): Promise<ReadonlyArray<{ subject: string; linesAdded: number; linesDeleted: number; commitHash: string; repoName: string }>> => {
        const rows: { subject: string; linesAdded: number; linesDeleted: number; commitHash: string; repoName: string }[] = [];
        let column: 'commit_message' | 'subject' = 'commit_message';
        for (let offset = 0; ; offset += 1000) {
          let { data, error } = await this.client
            .from('trail_session_commits')
            .select(`commit_hash,${column},lines_added,lines_deleted,repo:trail_repos!repo_id(repo_name)`)
            .lt('committed_at', cutoffIso)
            .range(offset, offset + 999);
          if (error && column === 'commit_message') {
            column = 'subject';
            const fb = await this.client
              .from('trail_session_commits')
              .select('commit_hash,subject,lines_added,lines_deleted,repo:trail_repos!repo_id(repo_name)')
              .lt('committed_at', cutoffIso)
              .range(offset, offset + 999);
            data = fb.data;
            error = fb.error;
          }
          if (error || !data || data.length === 0) break;
          for (const r of data as unknown as Array<{ repo?: { repo_name: string } | null; commit_hash: string; commit_message?: string | null; subject?: string | null; lines_added: number | null; lines_deleted: number | null }>) {
            const subject = String((r.commit_message ?? r.subject ?? '')).split('\n')[0];
            rows.push({
              subject,
              linesAdded: r.lines_added ?? 0,
              linesDeleted: r.lines_deleted ?? 0,
              commitHash: r.commit_hash,
              repoName: r.repo?.repo_name ?? '',
            });
          }
          if (data.length < 1000) break;
        }
        return rows;
      };

      // activity_session_commits は agent.loc 集計と prefix/repo 集計の両方で使う列を 1 回で取得し、
      // 元実装の 2 重 fetch (Loop 4 + Loop 5) を 1 回に統合する。
      const fetchSessionCommits = async (): Promise<CommitChartRow[]> => {
        const rows: CommitChartRow[] = [];
        let column: 'commit_message' | 'subject' = 'commit_message';
        for (let offset = 0; ; offset += 1000) {
          let { data, error } = await this.client
            .from('trail_session_commits')
            .select(`session_id,commit_hash,${column},committed_at,lines_added,lines_deleted,repo:trail_repos!repo_id(repo_name)`)
            .gte('committed_at', cutoffIso)
            .order('committed_at', { ascending: true })
            .range(offset, offset + 999);
          if (error && column === 'commit_message') {
            column = 'subject';
            const fallback = await this.client
              .from('trail_session_commits')
              .select('session_id,commit_hash,subject,committed_at,lines_added,lines_deleted,repo:trail_repos!repo_id(repo_name)')
              .gte('committed_at', cutoffIso)
              .order('committed_at', { ascending: true })
              .range(offset, offset + 999);
            data = fallback.data;
            error = fallback.error;
          }
          if (error || !data || data.length === 0) break;
          rows.push(...(data as unknown as Array<CommitChartRow & { repo?: { repo_name: string } | null }>).map((r) => ({ ...r, repo_name: r.repo?.repo_name ?? null })));
          if (data.length < 1000) break;
        }
        return rows;
      };

      // === Phase A: activity_daily_counts と sessions を並列取得 ===
      const [allDcRows, allSessionRows] = await Promise.all([fetchDailyCounts(), fetchSessions()]);

      const periodKey = (dateStr: string): string =>
        period === 'week' ? getMonday(dateStr) : dateStr;

      const { skillMap, toolDcMap, modelDcMap } = aggregateDailyCounts(allDcRows, periodKey);

      const splitKey = (k: string): [string, string] => {
        const sep = k.indexOf('::');
        return [k.slice(0, sep), k.slice(sep + 2)];
      };

      const skillStats = [...skillMap.entries()]
        .map(([k, count]) => { const [p, skill] = splitKey(k); return { period: p, skill, count, costUsd: 0 }; })
        .sort((a, b) => a.period.localeCompare(b.period));

      const sourceBySessionId = new Map<string, string>();
      const sessionStartById = new Map<string, string>();
      for (const s of allSessionRows) {
        const source = s.source === 'codex' ? 'Codex' : 'Claude Code';
        sourceBySessionId.set(s.id, source);
        if (s.start_time) sessionStartById.set(s.id, s.start_time);
      }

      // エラー集計: session start_time 基準（activity_daily_counts の timestamp 基準と異なる）
      const fetchSessionErrors = async (): Promise<Map<string, Record<string, number>>> => {
        const result = new Map<string, Record<string, number>>();
        const rows = await this.fetchToolCallsBySession<{ session_id: string; tool_name: string }>(
          [...sessionStartById.keys()],
          'session_id,tool_name',
          true,
        );
        for (const r of rows) {
          const start = sessionStartById.get(r.session_id);
          if (!start) continue;
          const p = periodKey(toJstDate(start));
          const tool = normalizeToolName(r.tool_name);
          const byTool = result.get(p) ?? {};
          byTool[tool] = (byTool[tool] ?? 0) + 1;
          result.set(p, byTool);
        }
        return result;
      };

      // === Phase B: activity_session_costs / activity_session_commits / session errors / commit baseline を並列取得 ===
      const [allCostRows, allCommitRows, errByPeriodTool, baselineRowsRaw] = await Promise.all([
        fetchSessionCosts(),
        fetchSessionCommits(),
        fetchSessionErrors(),
        fetchBaselineCommits(),
      ]);

      // baseline: 同一 commit_hash の重複を排除してから集計
      const baselineSeen = new Set<string>();
      const baselineRows: { subject: string; linesAdded: number; linesDeleted: number }[] = [];
      for (const r of baselineRowsRaw) {
        const id = `${r.repoName}:${r.commitHash}`;
        if (baselineSeen.has(id)) continue;
        baselineSeen.add(id);
        baselineRows.push({ subject: r.subject, linesAdded: r.linesAdded, linesDeleted: r.linesDeleted });
      }
      const commitBaseline = aggregateCommitBaseline(baselineRows);

      const errorRate = [...errByPeriodTool.entries()]
        .sort(([a], [b]) => a.localeCompare(b))
        .map(([p, byTool]) => ({ period: p, rate: 0, byTool }));

      const agentMap = new Map<string, { tokens: number; costUsd: number; loc: number }>();
      const addAgent = (periodKeyStr: string, agent: string, delta: Partial<{ tokens: number; costUsd: number; loc: number }>) => {
        const k = `${periodKeyStr}::${agent}`;
        const cur = agentMap.get(k) ?? { tokens: 0, costUsd: 0, loc: 0 };
        cur.tokens += delta.tokens ?? 0;
        cur.costUsd += delta.costUsd ?? 0;
        cur.loc += delta.loc ?? 0;
        agentMap.set(k, cur);
      };

      for (const c of allCostRows) {
        const agent = sourceBySessionId.get(c.session_id);
        if (!agent) continue;
        const start = sessionStartById.get(c.session_id);
        if (!start) continue;
        const p = periodKey(toJstDate(start));
        const tokens = (c.input_tokens ?? 0) + (c.output_tokens ?? 0) + (c.cache_read_tokens ?? 0) + (c.cache_creation_tokens ?? 0);
        addAgent(p, agent, { tokens, costUsd: c.estimated_cost_usd ?? 0 });
      }

      const toolCounts = [...toolDcMap.entries()].map(([k, e]) => {
        const sep = k.indexOf('|');
        return {
          period: k.slice(0, sep),
          tool: k.slice(sep + 1),
          count: e.count,
          tokens: e.tokens,
          durationMs: e.durationMs,
          tokenMissingRate: 0,
          tokenTotalTurns: 0,
          tokenMissingTurns: 0,
        };
      }).sort((a, b) => a.period.localeCompare(b.period) || b.count - a.count);

      const agentStats = [...agentMap.entries()]
        .map(([k, v]) => {
          const [p, agent] = splitKey(k);
          return {
            period: p,
            agent,
            tokens: v.tokens,
            costUsd: v.costUsd,
            loc: v.loc,
            // 欠損統計は「0 件」ではなく「未知」。この経路は trail_session_costs
            // （セッション単位の合計）から集計しており、ターン単位の素材を持たない。
            // 算出するには期間全体の trail_messages 走査が必要で、Supabase の egress
            // 超過を招いた生行全転送パターンそのものになるため意図的に持たない。
            // 消費側（buildAgentSeries）は total===0 を未知として扱い、欠損率を
            // 表示しない。0 を「欠損なし」と解釈する消費側を増やさないこと。
            tokenMissingRate: 0,
            tokenTotalTurns: 0,
            tokenMissingTurns: 0,
          };
        })
        .sort((a, b) => a.period.localeCompare(b.period) || a.agent.localeCompare(b.agent));

      const modelStats = [...modelDcMap.entries()].map(([k, v]) => {
        const sep = k.indexOf('::');
        return {
          period: k.slice(0, sep),
          model: k.slice(sep + 2),
          count: v.count,
          tokens: v.tokens,
          tokenMissingRate: 0,
          tokenTotalTurns: 0,
          tokenMissingTurns: 0,
        };
      }).sort((a, b) => a.period.localeCompare(b.period) || b.count - a.count);

      const extractPrefix = (subject: string): string => {
        const m = /^([a-z]+)(?:\([^)]*\))?!?:\s/i.exec(subject);
        return m ? m[1].toLowerCase() : 'other';
      };
      const seenHashes = new Set<string>();
      const prefixMap = new Map<string, { count: number; linesAdded: number; linesDeleted: number }>();
      const regressionByPeriodMap = new Map<string, number>();
      // 旧実装は activity_session_commits を 2 度フェッチしていた (Loop 4: agent.loc, Loop 5: prefix/repo)。
      // 同じ条件・同じテーブルなので allCommitRows 1 回の取得から両者を導出する。
      for (const c of allCommitRows) {
        const agent = sourceBySessionId.get(c.session_id);
        if (agent) {
          const p = periodKey(toJstDate(c.committed_at));
          addAgent(p, agent, { loc: c.lines_added ?? 0 });
        }
        const identity = `${c.repo_name ?? ''}:${c.commit_hash}`;
        if (seenHashes.has(identity)) continue;
        seenHashes.add(identity);
        const subject = (c.commit_message ?? c.subject ?? '').split('\n')[0];
        const prefix = extractPrefix(subject);
        const p = periodKey(toJstDate(c.committed_at));
        const commitKey = `${p}::${prefix}`;
        const e = prefixMap.get(commitKey) ?? { count: 0, linesAdded: 0, linesDeleted: 0 };
        e.count++;
        e.linesAdded += c.lines_added ?? 0;
        e.linesDeleted += c.lines_deleted ?? 0;
        prefixMap.set(commitKey, e);
        if (REGRESSION_FIX_RE.test(subject)) {
          regressionByPeriodMap.set(p, (regressionByPeriodMap.get(p) ?? 0) + 1);
        }
      }
      const commitRegressionByPeriod = [...regressionByPeriodMap.entries()]
        .map(([period, count]) => ({ period, count }))
        .sort((a, b) => a.period.localeCompare(b.period));

      const commitPrefixStats = [...prefixMap.entries()]
        .map(([k, e]) => { const [p, prefix] = splitKey(k); return { period: p, prefix, count: e.count, linesAdded: e.linesAdded, linesDeleted: e.linesDeleted }; })
        .sort((a, b) => a.period.localeCompare(b.period));

      // SHORTCUT: workspace フィルタ・選択肢は未対応（workspaces: [] を返し UI は All のみ）.
      // ceiling: tool/skill/model 系列の素材が repo 次元を持たない activity_daily_counts で、絞り込みには
      // trail_messages 級の生行転送（egress 超過の主因パターン）が要る. upgrade: Supabase 側に
      // repo 次元付きの日次集計テーブルを追加したらフィルタ対応へ.
      return { toolCounts, errorRate, skillStats, modelStats, agentStats, commitPrefixStats, aiFirstTryRate: [], qualityRates: [], commitBaseline, commitRegressionByPeriod, workspaces: [] };
    } catch (e) {
      console.error('[CombinedDataReader.getCombinedData] failed', e);
      return null;
    }
  }
}
