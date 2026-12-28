/**
 * CaravanDbSession のユニットテスト。
 *
 * 各 scope メソッド・初期化・cursor 前進・no-op 経路・エラーハンドリング・
 * statusWriter 分岐を実 in-memory DB への出力で検証する。
 * pipeline 関数は jest.mock でモックし、LLM 呼び出しは発生しない。
 */

import { BetterSqlite3CaravanDb } from '../../src/db/connection/BetterSqlite3CaravanDb';
import { attachTrailDbFromHandle } from '../../src/db/attach';
import type { CaravanBookDb } from '../../src/db/connection';
import type { CaravanLogger } from '../../src/logger';
import { CaravanDbSession, type CaravanDbSessionDeps } from '../../src/service/CaravanDbSession';

jest.mock('../../src/pipeline/runCodeIncremental', () => ({
  runCodeIncremental: jest.fn(),
}));
jest.mock('../../src/pipeline/runBugHistoryIncremental', () => ({
  runBugHistoryIncremental: jest.fn(),
}));
jest.mock('../../src/pipeline/runDriftDetection', () => ({
  runDriftDetection: jest.fn(),
}));

import { runCodeIncremental } from '../../src/pipeline/runCodeIncremental';
import { runBugHistoryIncremental } from '../../src/pipeline/runBugHistoryIncremental';
import { runDriftDetection } from '../../src/pipeline/runDriftDetection';

const mockRunCodeIncremental = runCodeIncremental as jest.MockedFunction<typeof runCodeIncremental>;
const mockRunBugHistoryIncremental = runBugHistoryIncremental as jest.MockedFunction<typeof runBugHistoryIncremental>;
const mockRunDriftDetection = runDriftDetection as jest.MockedFunction<typeof runDriftDetection>;

// ── Helper ────────────────────────────────────────────────────────────────

const silentLogger: CaravanLogger = { info: () => {}, error: () => {} };

function makeTrailDb(): BetterSqlite3CaravanDb {
  const db = BetterSqlite3CaravanDb.openInCaravan();
  db.run('PRAGMA foreign_keys = ON');
  db.run(`CREATE TABLE activity_sessions (
    id TEXT PRIMARY KEY, slug TEXT NOT NULL DEFAULT '', repo_name TEXT NOT NULL DEFAULT '',
    source TEXT NOT NULL DEFAULT 'claude_code'
      CHECK (source IN ('claude_code','codex','gemini','cursor','other'))
  ) STRICT`);
  // 最小 fixture（本番 trail.activity_messages は 37 列）。
  db.run(`CREATE TABLE activity_messages (
    uuid TEXT PRIMARY KEY, session_id TEXT NOT NULL REFERENCES activity_sessions(id) ON DELETE CASCADE,
    type TEXT NOT NULL, timestamp TEXT, text_content TEXT, user_content TEXT,
    tool_calls TEXT, subagent_type TEXT, skill TEXT,
    is_sidechain INTEGER NOT NULL DEFAULT 0
  ) STRICT`);
  return db;
}

async function makeCaravanDb(): Promise<CaravanBookDb> {
  const rawDb = BetterSqlite3CaravanDb.openInCaravan();
  rawDb.run('PRAGMA foreign_keys = ON');
  const { runMigrations } = await import('../../src/db/migrations/runner');
  runMigrations(rawDb);
  return { db: rawDb, save: jest.fn(), close: jest.fn(() => rawDb.close()) };
}

function makeSession(
  memDb: CaravanBookDb,
  trailDb: BetterSqlite3CaravanDb,
  // Deps 型を直接使う。旧実装の conditional type は constructor を関数型として判定して
  // never へ潰れ、overrides の実型が undefined になっていた（jest は transpile-only なので
  // 気づけず、初めて overrides を渡したテストで tsc だけが落ちた）。
  overrides: Partial<CaravanDbSessionDeps> = {},
): CaravanDbSession {
  attachTrailDbFromHandle(memDb.db, trailDb);
  return new CaravanDbSession({
    memDb,
    logger: silentLogger,
    gitRoot: '/tmp/test-repo',
    ...overrides,
  });
}

// ── Tests ─────────────────────────────────────────────────────────────────

describe('CaravanDbSession', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    // デフォルト: backfill window 拡張なし
    // デフォルト: failed-items retry は常に成功 no-op
  });

  // ── close() ────────────────────────────────────────────────────────────

  describe('close()', () => {
    it('calls memDb.save() and memDb.close()', async () => {
      const memDb = await makeCaravanDb();
      const trailDb = makeTrailDb();
      const session = makeSession(memDb, trailDb);
      session.close();
      expect(memDb.save).toHaveBeenCalled();
      expect(memDb.close).toHaveBeenCalled();
      trailDb.close();
    });
  });

  // ── runCode ────────────────────────────────────────────────────────────

  describe('runCode', () => {
    it('calls runCodeIncremental and returns ScopeResult', async () => {
      const memDb = await makeCaravanDb();
      const trailDb = makeTrailDb();
      const session = makeSession(memDb, trailDb);

      mockRunCodeIncremental.mockResolvedValue({
        status: 'ok',
        items_processed: 5,
      });

      const result = await session.runCode();

      expect(mockRunCodeIncremental).toHaveBeenCalledTimes(1);
      expect(result.scope).toBe('code_incremental');
      expect(result.status).toBe('ok');
      expect(result.itemsProcessed).toBe(5);
      expect(memDb.save).toHaveBeenCalled();

      trailDb.close();
    });

    it('returns skipped when code_incremental returns skipped', async () => {
      const memDb = await makeCaravanDb();
      const trailDb = makeTrailDb();
      const session = makeSession(memDb, trailDb);

      mockRunCodeIncremental.mockResolvedValue({
        status: 'skipped',
        items_processed: 0,
      });

      const result = await session.runCode();

      expect(result.status).toBe('skipped');

      trailDb.close();
    });

    it('returns error ScopeResult when runCodeIncremental throws', async () => {
      const memDb = await makeCaravanDb();
      const trailDb = makeTrailDb();
      const session = makeSession(memDb, trailDb);

      mockRunCodeIncremental.mockRejectedValue(new Error('code fail'));

      const result = await session.runCode();

      expect(result.status).toBe('error');
      expect(result.scope).toBe('code_incremental');
      expect(result.error).toContain('code fail');

      trailDb.close();
    });
  });

  // ── runBugHistory ──────────────────────────────────────────────────────

  describe('runBugHistory', () => {
    it('calls runBugHistoryIncremental and returns ScopeResult', async () => {
      const memDb = await makeCaravanDb();
      const trailDb = makeTrailDb();
      const session = makeSession(memDb, trailDb);

      mockRunBugHistoryIncremental.mockResolvedValue({ status: 'ok', items_processed: 4 });

      const result = await session.runBugHistory();

      expect(mockRunBugHistoryIncremental).toHaveBeenCalledTimes(1);
      expect(result.scope).toBe('bug_history_incremental');
      expect(result.status).toBe('ok');
      expect(result.itemsProcessed).toBe(4);
      expect(result.itemsFailed).toBe(0);
      expect(memDb.save).toHaveBeenCalled();

      trailDb.close();
    });

    it('returns error ScopeResult when runBugHistoryIncremental throws', async () => {
      const memDb = await makeCaravanDb();
      const trailDb = makeTrailDb();
      const session = makeSession(memDb, trailDb);

      mockRunBugHistoryIncremental.mockRejectedValue(new Error('bug fail'));

      const result = await session.runBugHistory();

      expect(result.status).toBe('error');
      expect(result.error).toContain('bug fail');

      trailDb.close();
    });
  });

  // ── runDrift ───────────────────────────────────────────────────────────

  describe('runDrift', () => {
    it('calls runDriftDetection and returns ScopeResult with combined event count', async () => {
      const memDb = await makeCaravanDb();
      const trailDb = makeTrailDb();
      const session = makeSession(memDb, trailDb);

      mockRunDriftDetection.mockResolvedValue({
        status: 'ok',
        events_inserted: 3,
        events_updated: 2,
        events_reopened: 1,
        events_redetect_suppressed: 0,
      });

      const result = await session.runDrift();

      expect(mockRunDriftDetection).toHaveBeenCalledTimes(1);
      expect(result.scope).toBe('drift_detection');
      expect(result.status).toBe('ok');
      expect(result.itemsProcessed).toBe(6); // 3 + 2 + 1(reopen)
      expect(result.itemsFailed).toBe(0);
      expect(memDb.save).toHaveBeenCalled();

      trailDb.close();
    });

    it('returns error ScopeResult when runDriftDetection throws', async () => {
      const memDb = await makeCaravanDb();
      const trailDb = makeTrailDb();
      const session = makeSession(memDb, trailDb);

      mockRunDriftDetection.mockRejectedValue(new Error('drift fail'));

      const result = await session.runDrift();

      expect(result.status).toBe('error');
      expect(result.scope).toBe('drift_detection');
      expect(result.error).toContain('drift fail');

      trailDb.close();
    });

    it('returns no-op result when drift returns 0 events', async () => {
      const memDb = await makeCaravanDb();
      const trailDb = makeTrailDb();
      const session = makeSession(memDb, trailDb);

      mockRunDriftDetection.mockResolvedValue({ status: 'ok', events_inserted: 0, events_updated: 0, events_reopened: 0, events_redetect_suppressed: 0 });

      const result = await session.runDrift();

      expect(result.itemsProcessed).toBe(0);
      expect(result.status).toBe('ok');

      trailDb.close();
    });
  });

  // ── statusWriter 分岐 ──────────────────────────────────────────────────

  describe('statusWriter integration', () => {
    it('calls statusWriter.start and statusWriter.finish when provided', async () => {
      const memDb = await makeCaravanDb();
      const trailDb = makeTrailDb();

      const statusWriter = {
        start: jest.fn(),
        update: jest.fn(),
        finish: jest.fn(),
        markAllSkipped: jest.fn(),
        initialize: jest.fn(),
      };

      attachTrailDbFromHandle(memDb.db, trailDb);
      const session = new CaravanDbSession({
        memDb,
        logger: silentLogger,
        gitRoot: '/tmp/test-repo',
        statusWriter: statusWriter as unknown as import('../../src/status/PipelineStatusWriter').PipelineStatusWriter,
      });

      mockRunDriftDetection.mockResolvedValue({ status: 'ok', events_inserted: 1, events_updated: 0, events_reopened: 0, events_redetect_suppressed: 0 });

      await session.runDrift();

      expect(statusWriter.start).toHaveBeenCalledWith('drift_detection');
      expect(statusWriter.finish).toHaveBeenCalledWith('drift_detection', 'ok', 1, 0);

      trailDb.close();
    });

    it('calls statusWriter.finish with error on exception', async () => {
      const memDb = await makeCaravanDb();
      const trailDb = makeTrailDb();

      const statusWriter = {
        start: jest.fn(),
        update: jest.fn(),
        finish: jest.fn(),
        markAllSkipped: jest.fn(),
        initialize: jest.fn(),
      };

      attachTrailDbFromHandle(memDb.db, trailDb);
      const session = new CaravanDbSession({
        memDb,
        logger: silentLogger,
        gitRoot: '/tmp/test-repo',
        statusWriter: statusWriter as unknown as import('../../src/status/PipelineStatusWriter').PipelineStatusWriter,
      });

      mockRunDriftDetection.mockRejectedValue(new Error('status fail'));

      const result = await session.runDrift();

      expect(statusWriter.finish).toHaveBeenCalledWith('drift_detection', 'error', 0, 0, expect.stringContaining('status fail'));
      expect(result.status).toBe('error');

      trailDb.close();
    });

  });

  // ── repoName はgitRootのbasename ─────────────────────────────────────

  describe('repoName from gitRoot', () => {
    it('passes repoName (basename of gitRoot) to runBugHistoryIncremental', async () => {
      const memDb = await makeCaravanDb();
      const trailDb = makeTrailDb();
      attachTrailDbFromHandle(memDb.db, trailDb);
      const session = new CaravanDbSession({
        memDb,
        logger: silentLogger,
        gitRoot: '/path/to/my-special-repo',
      });

      mockRunBugHistoryIncremental.mockResolvedValue({ status: 'ok', items_processed: 0 });

      await session.runBugHistory();

      const callArg = mockRunBugHistoryIncremental.mock.calls[0]?.[0];
      expect(callArg?.repoName).toBe('my-special-repo');

      trailDb.close();
    });
  });

  // ── コールバック経路 (save / progress / onTotal) ───────────────────────

  /** Incremental/Backfill Result の counter 部分（stub 用の全量ゼロ） */
  const zeroConversationCounters = {
    items_skipped: 0,
    entities_inserted: 0,
    entities_updated: 0,
    entities_suppressed: 0,
    edges_inserted: 0,
    edges_invalidated: 0,
    edges_suppressed: 0,
  } as const;

// ── review の取込元パス解決 ────────────────────────────────────
});
