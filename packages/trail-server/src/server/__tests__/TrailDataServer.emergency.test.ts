jest.mock('ws', () => ({
  WebSocketServer: jest.fn(() => ({ on: jest.fn(), close: jest.fn((cb?: () => void) => cb?.()) })),
}));

import { makeMockLogger } from '../../__test-helpers__/mockLogger';
import { TrailDataServer } from '../TrailDataServer';
import { createTestTrailDatabase } from '../../__tests__/support/createTestDb';
import type { TrailDatabase } from '@anytime-markdown/trail-db';

const SAFE_POINT = {
  createdAt: '2026-07-16T10:00:00.000Z',
  commitHash: 'a'.repeat(40),
  branch: 'develop',
  worktree: '/ws',
  label: 'before refactor',
  source: 'manual',
  sessionId: 'sess-1',
};

describe('/api/trail/safe-points', () => {
  let server: TrailDataServer;
  let db: TrailDatabase;
  let port: number;

  beforeEach(async () => {
    db = await createTestTrailDatabase();
    server = new TrailDataServer('/tmp', db, makeMockLogger());
    await server.start(0);
    port = server.port;
  });

  afterEach(async () => {
    await server.stop();
    db.close();
  });

  it('POST then GET safe-points round-trips', async () => {
    const post = await fetch(`http://127.0.0.1:${port}/api/trail/safe-points`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(SAFE_POINT),
    });
    expect(post.status).toBe(200);

    const res = await fetch(`http://127.0.0.1:${port}/api/trail/safe-points`);
    expect(res.status).toBe(200);
    const body = (await res.json()) as { safePoints: Array<Record<string, unknown>> };
    expect(body.safePoints).toHaveLength(1);
    expect(body.safePoints[0]?.['commitHash']).toBe('a'.repeat(40));
    expect(body.safePoints[0]?.['label']).toBe('before refactor');
    expect(body.safePoints[0]?.['source']).toBe('manual');
  });

  it('POST safe-points returns 400 when required fields are missing', async () => {
    const res = await fetch(`http://127.0.0.1:${port}/api/trail/safe-points`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ branch: 'develop' }),
    });
    expect(res.status).toBe(400);
  });

  it('POST safe-points returns 400 for malformed JSON', async () => {
    const res = await fetch(`http://127.0.0.1:${port}/api/trail/safe-points`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: '{broken',
    });
    expect(res.status).toBe(400);
  });

  it.each(['GET', 'POST'])('廃止した緊急イベントの %s は 404 を返す', async (method) => {
    const res = await fetch(`http://127.0.0.1:${port}/api/trail/emergency-log`, {
      method,
      ...(method === 'POST' ? { headers: { 'Content-Type': 'application/json' }, body: '{}' } : {}),
    });
    expect(res.status).toBe(404);
  });

  // CSRF 対策: クロスサイトの simple request（text/plain 等）は Content-Type ガードで拒否し、
  // ローカル分析 DB への書き込みを防ぐ。正規クライアント（フック curl / 拡張）は application/json を送る。
  it('POST safe-points rejects non-JSON Content-Type with 415 and does not write', async () => {
    const res = await fetch(`http://127.0.0.1:${port}/api/trail/safe-points`, {
      method: 'POST',
      headers: { 'Content-Type': 'text/plain' },
      body: JSON.stringify(SAFE_POINT),
    });
    expect(res.status).toBe(415);
    const list = await fetch(`http://127.0.0.1:${port}/api/trail/safe-points`);
    const body = (await list.json()) as { safePoints: unknown[] };
    expect(body.safePoints).toHaveLength(0);
  });

  it('POST safe-points rejects a request with no Content-Type with 415', async () => {
    const res = await fetch(`http://127.0.0.1:${port}/api/trail/safe-points`, {
      method: 'POST',
      body: JSON.stringify(SAFE_POINT),
    });
    expect(res.status).toBe(415);
  });

  it('POST safe-points accepts application/json with charset parameter', async () => {
    const res = await fetch(`http://127.0.0.1:${port}/api/trail/safe-points`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json; charset=utf-8' },
      body: JSON.stringify(SAFE_POINT),
    });
    expect(res.status).toBe(200);
  });
});
