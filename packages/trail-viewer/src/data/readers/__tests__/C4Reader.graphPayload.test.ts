/** @jest-environment node */
import type { SupabaseClient } from '@supabase/supabase-js';
import { encodeGraphPayload } from '@anytime-markdown/trail-activity/graphPayload';
import { C4Reader } from '../C4Reader';

const graph = { nodes: [{ id: 'file::a.ts', label: 'a.ts', type: 'file', filePath: 'a.ts', line: 1 }], edges: [], metadata: {} };

/** 表ごとに 1 行を返す fake client。 */
function clientWith(graphJson: string): SupabaseClient {
  const rows: Record<string, object> = {
    trail_repos: { repo_id: 1 },
    trail_releases: { release_id: 124 },
    trail_current_graphs: { commit_id: 'abc', graph_json: graphJson },
    trail_release_graphs: { graph_json: graphJson },
  };
  return {
    from: (table: string) => {
      const query = {
        select: () => query,
        eq: () => query,
        limit: () => query,
        maybeSingle: () => Promise.resolve({ data: rows[table], error: null }),
        returns: () => Promise.resolve({ data: [rows[table]], error: null }),
      };
      return query;
    },
  } as unknown as SupabaseClient;
}

describe('C4Reader のグラフ読み出し', () => {
  afterEach(() => jest.restoreAllMocks());

  it.each([
    ['圧縮済み', () => encodeGraphPayload(JSON.stringify(graph))],
    ['圧縮前の版が送った JSON', () => Promise.resolve(JSON.stringify(graph))],
  ])('%s のグラフを読める', async (_label, stored) => {
    const reader = new C4Reader(clientWith(await stored()));

    expect(await reader.getReleaseGraph('v1.29.0')).toEqual(graph);
    expect(await reader.getCurrentGraph('repo-a')).toEqual({ graph, commitId: 'abc' });
  });

  it('壊れたグラフは警告を出して null を返す', async () => {
    const warn = jest.spyOn(console, 'warn').mockImplementation(() => {});
    const reader = new C4Reader(clientWith('gzip:@@@'));

    expect(await reader.getReleaseGraph('v1.29.0')).toBeNull();
    expect(warn).toHaveBeenCalledTimes(1);
  });
});
