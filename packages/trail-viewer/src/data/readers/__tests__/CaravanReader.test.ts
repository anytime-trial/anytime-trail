import { CaravanReader } from '../CaravanReader';

const BASE = 'http://127.0.0.1:9999';

function mockFetch(status: number, body: unknown): jest.Mock {
  const mock = jest.fn().mockResolvedValue({
    ok: status >= 200 && status < 300,
    status,
    json: () => Promise.resolve(body),
  });
  globalThis.fetch = mock as unknown as typeof fetch;
  return mock;
}

afterEach(() => {
  jest.restoreAllMocks();
});

describe('CaravanReader.listDriftEvents', () => {
  it('returns array from server', async () => {
    const data = [{ id: 'd1', driftType: 'spec_vs_code', severity: 'warn' }];
    mockFetch(200, data);
    const rows = await new CaravanReader(BASE).listDriftEvents({});
    expect(rows).toEqual(data);
  });

  it('sends unresolvedOnly=true query param', async () => {
    const mock = mockFetch(200, []);
    await new CaravanReader(BASE).listDriftEvents({ unresolvedOnly: true });
    const url = (mock.mock.calls[0] as [string])[0];
    expect(url).toContain('unresolvedOnly=true');
  });

  it('sends severity filter', async () => {
    const mock = mockFetch(200, []);
    await new CaravanReader(BASE).listDriftEvents({ severity: 'error' });
    const url = (mock.mock.calls[0] as [string])[0];
    expect(url).toContain('severity=error');
  });

  it('returns empty array on HTTP error', async () => {
    mockFetch(500, null);
    expect(await new CaravanReader(BASE).listDriftEvents({})).toEqual([]);
  });
});

describe('CaravanReader.getDriftEventDetail', () => {
  it('returns detail object', async () => {
    const data = { id: 'd1', detailJson: { key: 'val' } };
    mockFetch(200, data);
    expect(await new CaravanReader(BASE).getDriftEventDetail('d1')).toEqual(data);
  });

  it('returns null on 404', async () => {
    mockFetch(404, null);
    expect(await new CaravanReader(BASE).getDriftEventDetail('no-such')).toBeNull();
  });
});

// drift の解決 API（POST /api/caravan/drift/events/:id/resolve）は削除した。解決は log.md の `drift 解決` から入る
it('CaravanReader は drift を解決する書き込みを持たない', () => {
  expect('resolveDriftEvent' in new CaravanReader(BASE)).toBe(false);
});

describe('CaravanReader.listRecurringBugs', () => {
  it('sends pkg filter', async () => {
    const mock = mockFetch(200, []);
    await new CaravanReader(BASE).listRecurringBugs({ pkg: 'trail-viewer' });
    expect((mock.mock.calls[0] as [string])[0]).toContain('pkg=trail-viewer');
  });
});

describe('CaravanReader.getBugHistory', () => {
  it('returns array', async () => {
    const data = [{ id: 'bf1', commitSha: 'abc' }];
    mockFetch(200, data);
    expect(await new CaravanReader(BASE).getBugHistory({})).toEqual(data);
  });
});

describe('CaravanReader.listUnaddressedReviewFindings', () => {
  it('sends daysSinceMin filter', async () => {
    const mock = mockFetch(200, []);
    await new CaravanReader(BASE).listUnaddressedReviewFindings({ daysSinceMin: 7 });
    expect((mock.mock.calls[0] as [string])[0]).toContain('daysSinceMin=7');
  });
});

describe('CaravanReader.getReviewHistory', () => {
  it('sends targetFilePath filter', async () => {
    const mock = mockFetch(200, []);
    await new CaravanReader(BASE).getReviewHistory({ targetFilePath: 'src/foo.ts' });
    expect((mock.mock.calls[0] as [string])[0]).toContain('targetFilePath=src%2Ffoo.ts');
  });
});

describe('CaravanReader.listInvalidations', () => {
  it('returns invalidation array', async () => {
    const data = [{ id: 'inv1', reason: 'rule_exclusive' }];
    mockFetch(200, data);
    expect(await new CaravanReader(BASE).listInvalidations({})).toEqual(data);
  });
});
