import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import type { PipelineStatusFile } from '@anytime-markdown/trail-caravan-book';
import type { TrailDatabase } from '@anytime-markdown/trail-db';

import { AnalyzeAllRunner } from '../AnalyzeAllRunner';
import { makeFakeScopeSession, makeCaravanBookWithSession } from './fakeCaravanScopeSession';

/**
 * LEP 経由で AnalyzeAllRunner.runImpl() が委譲動作することを確認する統合テスト。
 *
 * Step 3d 以降: Layer 3 は 3 個の memory analyzer が `wave_start:memory` に応答して
 * `CaravanBookService.openScopeSession()` の scope メソッドを呼ぶ。本 test は LEP wave モデルの
 * 不変条件 (save → memory 順序、Wave 2→3 barrier 等) を fake scope session で直接確認する。
 */

function makeLogSink(): { lines: string[]; appendLine: (m: string) => void } {
  const lines: string[] = [];
  return { lines, appendLine: (m: string) => lines.push(m) };
}

function makeFakeTrailDb(save: jest.Mock = jest.fn(), extra: Partial<Record<string, unknown>> = {}): TrailDatabase {
  return {
    save,
    getImportedFileMap: () => new Map(),
    isCommitResolutionDone: () => true,
    beginExternalTransaction: () => undefined,
    commitExternalTransaction: () => undefined,
    rollbackExternalTransaction: () => undefined,
    rebuildSessionCostsPublic: () => undefined,
    rebuildDailyCountsPublic: () => undefined,
    rebuildSessionStatsPublic: () => undefined,
    runBehaviorAnalysis: () => undefined,
    analyzeReleases: () => 0,
    backfillCommitFilesPublic: () => undefined,
    backfillSubagentTypePublic: () => undefined,
    backfillMessageCommits: () => 0,
    ...extra,
  } as unknown as TrailDatabase;
}

describe('AnalyzeAllRunner (LEP integration)', () => {
  let dir: string;

  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'analyze-all-lep-'));
  });
  afterEach(() => {
    rmSync(dir, { recursive: true, force: true });
  });

  it('emits Persist + memory analyzer log markers via LepOrchestrator', async () => {
    const fake = makeFakeScopeSession();
    const logSink = makeLogSink();
    const runner = new AnalyzeAllRunner({
      logSink,
      statePath: join(dir, 'analyze-all-runner.json'),
      trailDb: makeFakeTrailDb(),
      caravanBookService: makeCaravanBookWithSession(dir, fake.session),
    });

    await runner.runOnce('manual');

    const allLines = logSink.lines.join('\n');
    expect(allLines).toContain('[Persist] activity.db saved');
    expect(allLines).toContain('[BugHistoryCaravanAnalyzer] start');
    expect(allLines).toContain('[JudgmentLogCaravanAnalyzer] done');
    expect(allLines).not.toContain('[CaravanBookLegacy]');
  });

  it('memory fires only after activity.db save completes (Wave 2 → Wave 3 barrier)', async () => {
    const order: string[] = [];
    const save = jest.fn(() => { order.push('save'); });
    const fake = makeFakeScopeSession({ order, orderLabel: 'memory' });
    const runner = new AnalyzeAllRunner({
      logSink: makeLogSink(),
      statePath: join(dir, 'analyze-all-runner.json'),
      trailDb: makeFakeTrailDb(save),
      caravanBookService: makeCaravanBookWithSession(dir, fake.session),
    });

    await runner.runOnce('manual');
    expect(order).toEqual(['save', 'memory']);
    expect(fake.closed).toBe(1);
  });

  it('preserves error combination when both save and a memory scope throw', async () => {
    const save = jest.fn(() => { throw new Error('save boom'); });
    const fake = makeFakeScopeSession({ errorOnScope: 'runBugHistory', errorMessage: 'mem boom' });
    const runner = new AnalyzeAllRunner({
      logSink: makeLogSink(),
      statePath: join(dir, 'analyze-all-runner.json'),
      trailDb: makeFakeTrailDb(save),
      caravanBookService: makeCaravanBookWithSession(dir, fake.session),
    });

    const status = await runner.runOnce('manual');
    expect(status.lastError).toContain('importAll: save boom');
    expect(status.lastError).toContain('trail-caravan-book: mem boom');
    expect(status.ticksRun).toBe(0);
  });

  it('memory still runs when save throws (Wave 3 independent of Wave 2 error)', async () => {
    const save = jest.fn(() => { throw new Error('save boom'); });
    const fake = makeFakeScopeSession();
    const runner = new AnalyzeAllRunner({
      logSink: makeLogSink(),
      statePath: join(dir, 'analyze-all-runner.json'),
      trailDb: makeFakeTrailDb(save),
      caravanBookService: makeCaravanBookWithSession(dir, fake.session),
    });

    await runner.runOnce('manual');
    expect(fake.calls).toHaveLength(2); // 2 scope すべて実行
  });

  it('getLastImportResult aggregates analyzer counters (empty mock → all zero)', async () => {
    const fake = makeFakeScopeSession();
    const runner = new AnalyzeAllRunner({
      logSink: makeLogSink(),
      statePath: join(dir, 'analyze-all-runner.json'),
      trailDb: makeFakeTrailDb(),
      caravanBookService: makeCaravanBookWithSession(dir, fake.session),
      gitRoots: [],
    });

    expect(runner.getLastImportResult()).toBeNull();
    await runner.runOnce('manual');
    expect(runner.getLastImportResult()).toEqual({
      imported: 0,
      skipped: 0,
      commitsResolved: 0,
      releasesResolved: 0,
      releasesAnalyzed: 0,
      coverageImported: 0,
      currentCoverageImported: 0,
      messageCommitsBackfilled: 0,
    });
  });

  it('without trailDb (daemon mode): memory still runs via wave_start:memory', async () => {
    const fake = makeFakeScopeSession();
    const runner = new AnalyzeAllRunner({
      logSink: makeLogSink(),
      statePath: join(dir, 'analyze-all-runner.json'),
      caravanBookService: makeCaravanBookWithSession(dir, fake.session),
    });

    await runner.runOnce('manual');
    expect(fake.calls).toHaveLength(2);
  });

  it('activity.db missing → session unavailable → memory scopes skipped (no crash)', async () => {
    // openScopeSession が null を返す (実 activity.db 不在) ケース。
    const runner = new AnalyzeAllRunner({
      logSink: makeLogSink(),
      statePath: join(dir, 'analyze-all-runner.json'),
      caravanBookService: makeCaravanBookWithSession(dir, null),
    });
    const status = await runner.runOnce('manual');
    expect(status.lastError).toBeNull();
    expect(status.ticksRun).toBe(1);
  });

  it('Step 2d: full Layer 1 Ingester + Layer 2 primary analyzer pipeline runs', async () => {
    const fake = makeFakeScopeSession();
    const logSink = makeLogSink();
    const runner = new AnalyzeAllRunner({
      logSink,
      statePath: join(dir, 'analyze-all-runner.json'),
      trailDb: makeFakeTrailDb(),
      caravanBookService: makeCaravanBookWithSession(dir, fake.session),
      gitRoots: [],
    });

    await runner.runOnce('manual');

    const allLines = logSink.lines.join('\n');
    expect(allLines).toContain('[JsonlIngester]');
    expect(allLines).toContain('[GitIngester]');
    expect(allLines).toContain('[CoverageIngester]');
    expect(allLines).toContain('[MetaJsonIngester]');
    expect(allLines).toContain('[SessionImporter] start');
    expect(allLines).toContain('[SessionImporter] done');
    expect(allLines).toContain('[CommitResolver] done');
    expect(allLines).toContain('[ReleaseResolver] done');
    expect(allLines).toContain('[CodeGraphBuilder] done');
    expect(allLines).toContain('[CostRebuilder] done');
    expect(allLines).toContain('[BehaviorAnalyzer] done');
    expect(allLines).toContain('[CountsRebuilder] done');
    expect(allLines).toContain('[CommitFilesBackfiller] done');
    expect(allLines).toContain('[SubagentTypeBackfiller] done');
    expect(allLines).toContain('[MessageCommitMatcher] done');
    expect(allLines).toContain('[Persist] activity.db saved');
    expect(allLines).not.toContain('[ImportAllLegacy]');
  });

  it('Step 2d: enableIngesters=false → no activity.db import pipeline (memory only)', async () => {
    const save = jest.fn();
    const fake = makeFakeScopeSession();
    const logSink = makeLogSink();
    const runner = new AnalyzeAllRunner({
      logSink,
      statePath: join(dir, 'analyze-all-runner.json'),
      trailDb: makeFakeTrailDb(save),
      caravanBookService: makeCaravanBookWithSession(dir, fake.session),
      enableIngesters: false,
    });

    await runner.runOnce('manual');

    const allLines = logSink.lines.join('\n');
    expect(allLines).not.toContain('[JsonlIngester]');
    expect(allLines).not.toContain('[SessionImporter]');
    expect(allLines).not.toContain('[Persist]');
    expect(save).not.toHaveBeenCalled();
    expect(runner.getLastImportResult()).toBeNull();
    // memory は走る
    expect(fake.calls).toHaveLength(2);
  });

  it('stage=primary skips Wave 3 (memory not run)', async () => {
    const fake = makeFakeScopeSession();
    const runner = new AnalyzeAllRunner({
      logSink: makeLogSink(),
      statePath: join(dir, 'analyze-all-runner.json'),
      trailDb: makeFakeTrailDb(),
      caravanBookService: makeCaravanBookWithSession(dir, fake.session),
      stage: 'primary',
    });
    await runner.runOnce('manual');
    expect(fake.calls).toEqual([]); // Wave 3 が走らない
  });

  it('stage=primary writes pipeline-status.json with all memory scopes skipped', async () => {
    const fake = makeFakeScopeSession();
    const statusPath = join(dir, 'pipeline-status.json');
    const runner = new AnalyzeAllRunner({
      logSink: makeLogSink(),
      statePath: join(dir, 'analyze-all-runner.json'),
      trailDb: makeFakeTrailDb(),
      caravanBookService: makeCaravanBookWithSession(dir, fake.session),
      stage: 'primary',
      pipelineStatusFilePath: statusPath,
    });

    await runner.runOnce('manual');

    expect(existsSync(statusPath)).toBe(true);
    const file = JSON.parse(readFileSync(statusPath, 'utf-8')) as PipelineStatusFile;
    expect(file.pipelines.length).toBeGreaterThan(0);
    expect(file.pipelines.every((p) => p.state === 'skipped')).toBe(true);
    expect(file.pipelines.map((p) => p.scope)).toContain('bug_history_incremental');
    expect(file.pipelines.map((p) => p.scope)).toContain('judgment_log_incremental');
  });

  it('stage=primary+memory does NOT write skipped status (Wave 3 writer owns it)', async () => {
    const fake = makeFakeScopeSession();
    const statusPath = join(dir, 'pipeline-status.json');
    const runner = new AnalyzeAllRunner({
      logSink: makeLogSink(),
      statePath: join(dir, 'analyze-all-runner.json'),
      trailDb: makeFakeTrailDb(),
      caravanBookService: makeCaravanBookWithSession(dir, fake.session),
      stage: 'primary+memory',
      pipelineStatusFilePath: statusPath,
    });

    await runner.runOnce('manual');

    // memory wave を含む stage では runner は skipped を書かない (Wave 3 側 writer に委ねる)。
    // fake session は status を書かないため、ファイルは作られない。
    expect(existsSync(statusPath)).toBe(false);
    expect(fake.calls).toHaveLength(2); // memory は走る
  });

  it('stage=disabled also marks memory scopes skipped when status path given', async () => {
    const fake = makeFakeScopeSession();
    const statusPath = join(dir, 'pipeline-status.json');
    const runner = new AnalyzeAllRunner({
      logSink: makeLogSink(),
      statePath: join(dir, 'analyze-all-runner.json'),
      trailDb: makeFakeTrailDb(),
      caravanBookService: makeCaravanBookWithSession(dir, fake.session),
      stage: 'disabled',
      pipelineStatusFilePath: statusPath,
    });

    await runner.runOnce('manual');

    const file = JSON.parse(readFileSync(statusPath, 'utf-8')) as PipelineStatusFile;
    expect(file.pipelines.every((p) => p.state === 'skipped')).toBe(true);
  });

  it('stage=memory runs only Wave 3 (memory runs, no import save)', async () => {
    const save = jest.fn();
    const fake = makeFakeScopeSession();
    const runner = new AnalyzeAllRunner({
      logSink: makeLogSink(),
      statePath: join(dir, 'analyze-all-runner.json'),
      trailDb: makeFakeTrailDb(save),
      caravanBookService: makeCaravanBookWithSession(dir, fake.session),
      stage: 'memory',
    });
    await runner.runOnce('manual');
    expect(fake.calls).toHaveLength(2); // memory は走る
    expect(save).not.toHaveBeenCalled(); // Wave 2 (PersistAnalyzer) は走らない
  });

  it('stage=disabled runs nothing', async () => {
    const save = jest.fn();
    const fake = makeFakeScopeSession();
    const runner = new AnalyzeAllRunner({
      logSink: makeLogSink(),
      statePath: join(dir, 'analyze-all-runner.json'),
      trailDb: makeFakeTrailDb(save),
      caravanBookService: makeCaravanBookWithSession(dir, fake.session),
      stage: 'disabled',
    });
    await runner.runOnce('manual');
    expect(fake.calls).toEqual([]);
    expect(save).not.toHaveBeenCalled();
  });
});
