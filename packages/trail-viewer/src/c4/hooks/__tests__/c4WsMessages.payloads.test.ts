import { parseCoveragePayload, parseDocsPayload, parseReleasesPayload } from '../c4WsMessages';

describe('parseReleasesPayload', () => {
  it('reads both the string form and the object form, and drops the rest', () => {
    expect(parseReleasesPayload(['v1', { tag: 'v2', repoName: 'r' }, { tag: 'v3', repoName: 1 }, null, 4])).toEqual([
      { tag: 'v1', repoName: null },
      { tag: 'v2', repoName: 'r' },
      { tag: 'v3', repoName: null },
    ]);
  });

  it('returns null when the response is not an array', () => {
    expect(parseReleasesPayload({ error: 'x' })).toBeNull();
  });
});

describe('parseDocsPayload', () => {
  it('returns null for a malformed response so that the caller keeps its list', () => {
    expect(parseDocsPayload(null)).toBeNull();
    expect(parseDocsPayload({ docs: 'x' })).toBeNull();
    expect(parseDocsPayload({ docs: [] })).toEqual([]);
  });
});

describe('parseCoveragePayload', () => {
  it('falls back to null for missing parts', () => {
    expect(parseCoveragePayload(null)).toEqual({ coverageMatrix: null, coverageDiff: null });
    const coverageMatrix = { entries: [] };
    expect(parseCoveragePayload({ coverageMatrix })).toEqual({ coverageMatrix, coverageDiff: null });
  });
});
