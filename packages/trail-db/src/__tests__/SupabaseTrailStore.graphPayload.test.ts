import { createClient } from '@supabase/supabase-js';
import { decodeGraphPayload } from '@anytime-markdown/trail-activity/graphPayload';
import { SupabaseTrailStore } from '../SupabaseTrailStore';

jest.mock('@supabase/supabase-js', () => ({ createClient: jest.fn() }));

type Payload = { graph_json: string };

describe('SupabaseTrailStore のグラフ送信', () => {
  const graphJson = JSON.stringify({
    nodes: Array.from({ length: 5_000 }, (_, i) => ({ id: `file::src/f${i}.ts`, type: 'file' })), edges: [], metadata: {},
  });
  let sent: Array<{ table: string; payload: Payload }>;
  let store: SupabaseTrailStore;

  beforeEach(async () => {
    sent = [];
    (createClient as jest.Mock).mockReturnValue({
      from: (table: string) => ({
        upsert: (payload: Payload) => { sent.push({ table, payload }); return Promise.resolve({ error: null }); },
      }),
    });
    store = new SupabaseTrailStore('https://example.test', 'service-key');
    await store.connect();
  });

  it.each([
    ['trail_release_graphs', () => store.upsertReleaseGraph(124, graphJson, '2026-01-01T00:00:00.000Z')],
    ['trail_current_graphs', () => store.upsertCurrentGraph(1, graphJson, 'abc')],
  ])('%s の graph_json を圧縮して送る', async (table, send) => {
    await send();

    expect(sent.map((s) => s.table)).toEqual([table]);
    const stored = sent[0].payload.graph_json;
    expect(stored.length).toBeLessThan(graphJson.length / 5);
    expect(await decodeGraphPayload(stored)).toBe(graphJson);
  });
});
