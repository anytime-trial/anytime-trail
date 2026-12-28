import { handleListUnaddressedReviewFindings } from '../../tools/listUnaddressedReviewFindings';

const mockWorkspace = process.cwd();

// resolveCaravanDbPath は実ファイルの存在を検査する（不在なら throw）。ここでは
// openCaravanBookDb をモックしているため、パス解決も併せてモックする。
jest.mock('../../dbPath', () => ({
  ...jest.requireActual('../../dbPath'),
  resolveCaravanDbPath: () => '/tmp/mcp-trail-test/caravan-book.db',
  resolveWorkspacePath: () => ({ path: mockWorkspace }),
}));

jest.mock('@anytime-markdown/trail-caravan-book/query', () => ({
  noopLogger: { info: () => {}, error: () => {}, warn: () => {} },
  openCaravanBookDb: jest.fn().mockResolvedValue({
    db: {},
    close: jest.fn(),
  }),
  truncationReasons: jest.requireActual('@anytime-markdown/trail-caravan-book/query').truncationReasons,
  listUnaddressedReviewFindingsPage: jest.fn().mockReturnValue({ items: [
    {
      finding_id: 'rf-1',
      review_id: 'rv-1',
      category: 'logic',
      severity: 'warn',
      finding_text: 'null check missing',
      suggestion_text: 'add guard',
      target_file_path: 'src/foo.ts',
      target_symbol: null,
      recorded_at: '2026-03-01T00:00:00.000Z',
    },
  ], total: 1, missingFilesExcluded: 0 }),
}));

describe('handleListUnaddressedReviewFindings', () => {
  beforeEach(() => {
    jest.clearAllMocks();
  });

  test('calls listUnaddressedReviewFindings with correct filters (I21)', async () => {
    const { listUnaddressedReviewFindingsPage: mockFn } = jest.requireMock('@anytime-markdown/trail-caravan-book/query');

    const { items: result } = await handleListUnaddressedReviewFindings({ severity: 'warn', daysSinceMin: 30 });

    expect(mockFn).toHaveBeenCalledWith(expect.objectContaining({
      severity: 'warn',
      daysSinceMin: 30,
    }));
    expect(result).toHaveLength(1);
    expect(result[0].finding_id).toBe('rf-1');
  });

  test('passes file_path and category filters', async () => {
    const { listUnaddressedReviewFindingsPage: mockFn } = jest.requireMock('@anytime-markdown/trail-caravan-book/query');

    await handleListUnaddressedReviewFindings({ target_file_path: 'src/foo.ts', category: 'logic' });

    expect(mockFn).toHaveBeenCalledWith(expect.objectContaining({
      target_file_path: 'src/foo.ts',
      category: 'logic',
    }));
  });

  // P1 (観点キー): checklist_ref フィルタも trail-caravan-book へ素通しされる
  test('passes checklist_ref filter', async () => {
    const { listUnaddressedReviewFindingsPage: mockFn } = jest.requireMock('@anytime-markdown/trail-caravan-book/query');

    await handleListUnaddressedReviewFindings({ checklist_ref: 'none' });

    expect(mockFn).toHaveBeenCalledWith(expect.objectContaining({
      checklist_ref: 'none',
    }));
  });

  test('既定ではワークスペースでの実在を渡し、除いた件数を missing_files_excluded で申告する', async () => {
    const { listUnaddressedReviewFindingsPage: mockFn } = jest.requireMock('@anytime-markdown/trail-caravan-book/query');
    mockFn.mockReturnValueOnce({ items: [], total: 0, missingFilesExcluded: 3 });

    const result = await handleListUnaddressedReviewFindings({ handling: 'deferred' });

    const { fileExists, handling } = mockFn.mock.calls[0][0];
    expect(handling).toBe('deferred');
    expect(fileExists('package.json')).toBe(true);
    expect(fileExists('no/such/file.ts')).toBe(false);
    expect(fileExists('../../package.json')).toBe(false);
    expect(result.incomplete).toEqual([{ kind: 'missing_files_excluded', unit: 'review_findings', count: 3 }]);
  });

  test('include_missing_files なら実在を渡さない', async () => {
    const { listUnaddressedReviewFindingsPage: mockFn } = jest.requireMock('@anytime-markdown/trail-caravan-book/query');

    const result = await handleListUnaddressedReviewFindings({ include_missing_files: true });

    expect(mockFn.mock.calls[0][0].fileExists).toBeUndefined();
    expect(result.incomplete).toBeUndefined();
  });

  test('closes db handle after call', async () => {
    const { openCaravanBookDb } = jest.requireMock('@anytime-markdown/trail-caravan-book/query');

    await handleListUnaddressedReviewFindings({});

    const handle = await openCaravanBookDb.mock.results[0].value;
    expect(handle.close).toHaveBeenCalledTimes(1);
  });
});
