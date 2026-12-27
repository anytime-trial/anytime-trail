import { addUsage, fetchAllPages, getMonday, normalizeToolName, toJstDate, type UsageTotals } from '../readerUtils';

function pagedSource(total: number, failAtCall?: number) {
  const ranges: [number, number][] = [];
  const page = async (from: number, to: number) => {
    ranges.push([from, to]);
    if (ranges.length === failAtCall) return { data: null, error: { message: 'boom' } };
    return { data: Array.from({ length: Math.max(0, Math.min(to + 1, total) - from) }, (_, i) => from + i), error: null };
  };
  return { page, ranges };
}

describe('fetchAllPages', () => {
  it('reads every page until a short one', async () => {
    const { page, ranges } = pagedSource(2300);
    const result = await fetchAllPages<number>(page);
    expect(result.failed).toBe(false);
    expect(result.rows).toHaveLength(2300);
    expect(result.rows.at(-1)).toBe(2299);
    expect(ranges).toEqual([[0, 999], [1000, 1999], [2000, 2999]]);
  });

  it('stops after an empty page when the total is a multiple of the page size', async () => {
    const { page, ranges } = pagedSource(1000);
    expect((await fetchAllPages<number>(page)).rows).toHaveLength(1000);
    expect(ranges).toHaveLength(2);
  });

  it('keeps the rows read before a failed page and reports the failure', async () => {
    const { page } = pagedSource(2300, 2);
    const result = await fetchAllPages<number>(page);
    expect(result.failed).toBe(true);
    expect(result.rows).toHaveLength(1000);
  });
});

describe('toJstDate', () => {
  it('moves to the next day at 15:00 UTC', () => {
    expect(toJstDate('2026-12-31T14:59:59.999Z')).toBe('2026-12-31');
    expect(toJstDate('2026-12-31T15:00:00.000Z')).toBe('2027-01-01');
  });
});

describe('getMonday', () => {
  it.each([
    ['2026-12-21', '2026-12-21'],
    ['2026-12-27', '2026-12-21'],
    ['2027-01-01', '2026-12-28'],
  ])('%s belongs to the week of %s', (date, monday) => {
    expect(getMonday(date)).toBe(monday);
  });
});

describe('normalizeToolName', () => {
  it.each([
    ['mcp__trail__list', 'mcp__trail'],
    ['mcp__trail', 'mcp__trail'],
    ['Edit', 'Edit'],
  ])('%s -> %s', (name, expected) => {
    expect(normalizeToolName(name)).toBe(expected);
  });
});

describe('addUsage', () => {
  it('accumulates per key', () => {
    const map = new Map<string, UsageTotals>();
    addUsage(map, 'a', { count: 1, tokens: 2, durationMs: 3 });
    addUsage(map, 'a', { count: 1, tokens: 5, durationMs: 7 });
    expect(map.get('a')).toEqual({ count: 2, tokens: 7, durationMs: 10 });
  });
});
