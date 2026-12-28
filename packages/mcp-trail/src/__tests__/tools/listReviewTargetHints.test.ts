import { handleListReviewTargetHints } from '../../tools/listReviewTargetHints';

// resolveCaravanDbPath は実ファイルの存在を検査する（不在なら throw）。ここでは
// openCaravanBookDb をモックしているため、パス解決も併せてモックする。
jest.mock('../../dbPath', () => ({
  ...jest.requireActual('../../dbPath'),
  resolveCaravanDbPath: () => '/tmp/mcp-trail-test/caravan-book.db',
}));

jest.mock('@anytime-markdown/trail-caravan-book/query', () => ({
  noopLogger: { info: () => {}, error: () => {}, warn: () => {} },
  openCaravanBookDb: jest.fn().mockResolvedValue({
    db: {},
    close: jest.fn(),
  }),
  truncationReasons: jest.requireActual('@anytime-markdown/trail-caravan-book/query').truncationReasons,
  listReviewTargetHintsPage: jest.fn().mockReturnValue({ items: [
    { target_ref: 'src/hotspot.ts', priority: 'high', reason: 'unresolved review finding drift' },
    { target_ref: 'src/regressed.ts', priority: 'high', reason: 'regression fix in last 30 days' },
  ], total: 2 }),
}));

describe('handleListReviewTargetHints', () => {
  beforeEach(() => {
    jest.clearAllMocks();
  });

  test('returns hints in the order the query gives them', async () => {
    const { items: result } = await handleListReviewTargetHints({});

    expect(result.map((h) => [h.target_ref, h.priority])).toEqual([
      ['src/hotspot.ts', 'high'],
      ['src/regressed.ts', 'high'],
    ]);
  });

  test('passes limit through', async () => {
    const { listReviewTargetHintsPage: mockFn } = jest.requireMock('@anytime-markdown/trail-caravan-book/query');

    await handleListReviewTargetHints({ limit: 5 });

    expect(mockFn).toHaveBeenCalledWith(expect.objectContaining({ limit: 5 }));
  });

  test('closes db handle after call', async () => {
    const { openCaravanBookDb } = jest.requireMock('@anytime-markdown/trail-caravan-book/query');

    await handleListReviewTargetHints({});

    const handle = await openCaravanBookDb.mock.results[0].value;
    expect(handle.close).toHaveBeenCalledTimes(1);
  });
});
