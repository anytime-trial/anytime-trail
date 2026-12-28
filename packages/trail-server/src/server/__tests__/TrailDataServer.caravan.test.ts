
jest.mock('ws', () => ({
  WebSocketServer: jest.fn(() => ({ on: jest.fn(), close: jest.fn((cb?: () => void) => cb?.()) })),
}));
jest.mock('@anytime-markdown/trail-activity/c4', () => {
  const actual = jest.requireActual('@anytime-markdown/trail-activity/c4');
  return { ...actual, fetchC4Model: jest.fn() };
});

// CaravanApiHandler を mock してルーティングのみをテストする
// (TrailDataServer が /tmp の nativeBinding を渡すと better-sqlite3 が解決失敗するため)
jest.mock('../CaravanApiHandler', () => {
  const mockHandler = {
    getBugHistory: jest.fn().mockResolvedValue([{ commitSha: 'abc' }]),
    getBugCausalInfo: jest.fn().mockResolvedValue({ bugEntityId: 'ent-1' }),
    listUnaddressedReviewFindings: jest.fn().mockResolvedValue([{ id: 'rf-1' }]),
    getReviewHistory: jest.fn().mockResolvedValue([{ id: 'rf-1' }]),
    dispose: jest.fn(),
  };
  return {
    CaravanApiHandler: jest.fn().mockImplementation(() => mockHandler),
  };
});

import { makeMockLogger } from '../../__test-helpers__/mockLogger';
import { TrailDataServer } from '../TrailDataServer';
import { createTestTrailDatabase } from '../../__tests__/support/createTestDb';
import type { TrailDatabase } from '@anytime-markdown/trail-db';

describe('Caravan API HTTP endpoints via TrailDataServer (routing tests)', () => {
  let server: TrailDataServer;
  let trailDb: TrailDatabase;
  let port: number;

  beforeEach(async () => {
    trailDb = await createTestTrailDatabase();
    server = new TrailDataServer('/tmp', trailDb, makeMockLogger());
    await server.start(0);
    port = server.port;
  });

  afterEach(async () => {
    await server.stop();
    trailDb.close();
  });

  it('GET /api/caravan/bugs/history returns 200 with bug history', async () => {
    const res = await fetch(`http://127.0.0.1:${port}/api/caravan/bugs/history`);
    expect(res.status).toBe(200);
    const body = await res.json() as Array<{ commitSha: string }>;
    expect(Array.isArray(body)).toBe(true);
  });

  it('GET /api/caravan/bugs/causal returns 400 when bugEntityId missing', async () => {
    const res = await fetch(`http://127.0.0.1:${port}/api/caravan/bugs/causal`);
    expect(res.status).toBe(400);
    const body = await res.json() as { error: string };
    expect(body.error).toMatch(/bugEntityId/i);
  });

  it('GET /api/caravan/bugs/causal returns 200 with causal info when bugEntityId provided', async () => {
    const res = await fetch(`http://127.0.0.1:${port}/api/caravan/bugs/causal?bugEntityId=ent-1`);
    expect(res.status).toBe(200);
    const body = await res.json() as { bugEntityId: string } | null;
    expect(body).not.toBeNull();
  });

  it('GET /api/caravan/reviews/unaddressed returns 200 with findings', async () => {
    const res = await fetch(`http://127.0.0.1:${port}/api/caravan/reviews/unaddressed`);
    expect(res.status).toBe(200);
    const body = await res.json() as unknown[];
    expect(Array.isArray(body)).toBe(true);
  });

  it('GET /api/caravan/reviews/unaddressed supports filter params', async () => {
    const res = await fetch(`http://127.0.0.1:${port}/api/caravan/reviews/unaddressed?severity=error&category=logic&daysSinceMin=7&limit=20`);
    expect(res.status).toBe(200);
  });

  it('GET /api/caravan/reviews/history returns 200 with review history', async () => {
    const res = await fetch(`http://127.0.0.1:${port}/api/caravan/reviews/history`);
    expect(res.status).toBe(200);
    const body = await res.json() as unknown[];
    expect(Array.isArray(body)).toBe(true);
  });

  it('GET /api/caravan/reviews/history supports targetFilePath param', async () => {
    const res = await fetch(`http://127.0.0.1:${port}/api/caravan/reviews/history?targetFilePath=src/foo.ts&limit=10`);
    expect(res.status).toBe(200);
  });

  it('GET /api/caravan/entities/top は撤去済みで 404 を返す', async () => {
    const res = await fetch(`http://127.0.0.1:${port}/api/caravan/entities/top`);
    expect(res.status).toBe(404);
  });

  it('GET /api/caravan/edges/invalidations は撤去済みで 404 を返す', async () => {
    const res = await fetch(`http://127.0.0.1:${port}/api/caravan/edges/invalidations`);
    expect(res.status).toBe(404);
  });
});
