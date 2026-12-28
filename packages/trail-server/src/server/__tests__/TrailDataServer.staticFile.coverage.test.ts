
jest.mock('ws', () => ({
  WebSocketServer: jest.fn(() => ({ on: jest.fn(), close: jest.fn((cb?: () => void) => cb?.()) })),
}));
jest.mock('@anytime-markdown/trail-activity/c4', () => {
  const actual = jest.requireActual('@anytime-markdown/trail-activity/c4');
  return { ...actual, fetchC4Model: jest.fn() };
});

import { makeMockLogger } from '../../__test-helpers__/mockLogger';
import { TrailDataServer } from '../TrailDataServer';
import { createTestTrailDatabase } from '../../__tests__/support/createTestDb';
import type { TrailDatabase } from '@anytime-markdown/trail-db';

// ---------------------------------------------------------------------------
// serveStaticFile — when file exists (distPath = 一時フォルダ)
// ---------------------------------------------------------------------------

describe('GET /trailstandalone.js — file exists', () => {
  let server: TrailDataServer;
  let db: TrailDatabase;
  let port: number;
  let tmpDir: string;

  beforeEach(async () => {
    const fs = await import('node:fs');
    const os = await import('node:os');
    const path = await import('node:path');
    // 保護領域フォールバックを避けるため一時ディレクトリを distPath にする
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'trail-static-'));
    fs.writeFileSync(path.join(tmpDir, 'trailstandalone.js'), 'console.log("test")');
    db = await createTestTrailDatabase();
    server = new TrailDataServer(tmpDir, db, makeMockLogger());
    await server.start(0);
    port = server.port;
  });

  afterEach(async () => {
    await server.stop();
    db.close();
    const fs = await import('node:fs');
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  it('returns 200 when static file exists in distPath', async () => {
    const res = await fetch(`http://127.0.0.1:${port}/trailstandalone.js`);
    expect(res.status).toBe(200);
    expect(await res.text()).toBe('console.log("test")');
  });
});
