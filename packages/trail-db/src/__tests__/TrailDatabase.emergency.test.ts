import { createTestTrailDatabase } from './support/createTestDb';
import type { TrailDatabase } from '../TrailDatabase';

const TS = '2026-07-16T10:00:00.000Z';

function safePoint(overrides: Partial<Parameters<TrailDatabase['recordSafePoint']>[0]> = {}) {
  return {
    createdAt: TS,
    commitHash: 'a'.repeat(40),
    branch: 'develop',
    worktree: '/ws',
    label: '',
    source: 'stop_hook' as const,
    sessionId: null,
    ...overrides,
  };
}

describe('TrailDatabase emergency (activity_safe_points)', () => {
  let db: TrailDatabase;

  beforeEach(async () => {
    db = await createTestTrailDatabase();
  });

  afterEach(() => {
    db.close();
  });

  it('records and lists safe points in created_at descending order', () => {
    db.recordSafePoint(safePoint({ createdAt: '2026-07-16T10:00:00.000Z', label: 'old' }));
    db.recordSafePoint(safePoint({ createdAt: '2026-07-16T11:00:00.000Z', label: 'new' }));

    const points = db.listSafePoints();
    expect(points).toHaveLength(2);
    expect(points[0]?.label).toBe('new');
    expect(points[1]?.label).toBe('old');
    expect(points[0]?.commitHash).toBe('a'.repeat(40));
    expect(points[0]?.source).toBe('stop_hook');
    expect(points[0]?.sessionId).toBeNull();
  });

  it('respects the list limit', () => {
    for (let i = 0; i < 5; i += 1) {
      db.recordSafePoint(safePoint({ createdAt: `2026-07-16T10:0${i}:00.000Z` }));
    }
    expect(db.listSafePoints(2)).toHaveLength(2);
  });

  it('prunes safe points beyond the retention cap (500)', () => {
    for (let i = 0; i < 502; i += 1) {
      const minutes = String(i % 60).padStart(2, '0');
      const hours = String(Math.floor(i / 60)).padStart(2, '0');
      db.recordSafePoint(safePoint({ createdAt: `2026-07-16T${hours}:${minutes}:00.000Z`, label: `p${i}` }));
    }
    const points = db.listSafePoints(1000);
    expect(points).toHaveLength(500);
    // 最古の 2 件（p0, p1）が削除されている
    expect(points.some((p) => p.label === 'p0')).toBe(false);
    expect(points.some((p) => p.label === 'p1')).toBe(false);
    expect(points.some((p) => p.label === 'p501')).toBe(true);
  });

  it('is idempotent for identical safe points (at-least-once drain resend is absorbed)', () => {
    const input = safePoint({ sessionId: 'sess-sp', label: 'stop' });
    db.recordSafePoint(input);
    db.recordSafePoint(input); // 再送（spool drain の POST タイムアウト後の再試行を模擬）
    expect(db.listSafePoints().filter((p) => p.sessionId === 'sess-sp')).toHaveLength(1);

    // sessionId が null でも冪等（IS 比較で NULL 同士が一致すること）
    const nullInput = safePoint({ sessionId: null, label: 'null-key' });
    db.recordSafePoint(nullInput);
    db.recordSafePoint(nullInput);
    expect(db.listSafePoints().filter((p) => p.label === 'null-key')).toHaveLength(1);

    // 内容が 1 列でも異なれば別のセーフポイントとして記録される
    db.recordSafePoint(safePoint({ sessionId: 'sess-sp', label: 'stop', createdAt: '2026-07-16T12:00:00.000Z' }));
    expect(db.listSafePoints().filter((p) => p.sessionId === 'sess-sp')).toHaveLength(2);
  });

  it('rejects an invalid safe point source via CHECK constraint', () => {
    expect(() =>
      db.recordSafePoint(safePoint({ source: 'invalid' as never })),
    ).toThrow();
  });
});
