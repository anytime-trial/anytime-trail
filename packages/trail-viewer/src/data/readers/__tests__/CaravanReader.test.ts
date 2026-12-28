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
