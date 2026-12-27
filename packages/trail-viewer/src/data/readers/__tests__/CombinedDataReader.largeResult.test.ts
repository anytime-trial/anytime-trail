import { CombinedDataReader } from '../CombinedDataReader';

const TOTAL = 200_000;

function query(resolve: (from: number, to: number) => readonly unknown[]) {
  let range: [number, number] = [0, 999];
  const q: Record<string, unknown> = {};
  for (const method of ['select', 'eq', 'in', 'gte', 'lte', 'neq']) q[method] = () => q;
  q.range = (from: number, to: number) => { range = [from, to]; return q; };
  q.then = (done: (v: unknown) => unknown) => Promise.resolve(done({ data: resolve(...range), error: null }));
  return q;
}

describe('CombinedDataReader.getDayToolMetrics', () => {
  it('引数の数の上限を超える行数でも集計できる', async () => {
    const row = { session_id: 's', tool_name: 'Edit', file_path: null, command: null, is_error: 0 };
    const client = {
      from: (table: string) => query((from, to) => {
        if (table === 'trail_sessions') return [{ id: 's' }];
        if (table === 'trail_daily_counts') return [{ kind: 'tool', key: 'Edit', count: 1, tokens: 0, duration_ms: 0 }];
        return Array.from({ length: Math.max(0, Math.min(to + 1, TOTAL) - from) }, () => row);
      }),
    };
    const metrics = await new CombinedDataReader(client as never).getDayToolMetrics('2026-12-01');
    expect(metrics?.totalEdits).toBe(TOTAL);
  });
});
