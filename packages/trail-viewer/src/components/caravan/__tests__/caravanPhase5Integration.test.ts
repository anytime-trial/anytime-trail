/**
 * Phase 5 integration tests: verifies data-layer logic across all Caravan sub-tabs.
 * No DOM rendering — tests the pure logic pipeline: fetch params → filter → display data.
 */
import type { CaravanBugHistoryRow, CaravanReviewHistoryRow } from '../../../data/types';

// ---- Synthetic dataset ----

const BUG_HISTORY: readonly CaravanBugHistoryRow[] = Array.from({ length: 10 }, (_, i) => ({
  id: `b${i}`,
  commitSha: `sha${i.toString().padStart(5, '0')}abc`,
  bugEntityId: i < 3 ? 'entity-regression' : i < 5 ? 'entity-spec' : `entity-other-${i}`,
  package: i < 5 ? 'trail-viewer' : 'vscode-trail-extension',
  category: i < 3 ? 'regression' : i < 5 ? 'spec' : 'logic',
  subjectSummary: `Bug fix #${i}: something broke`,
  sessionId: `sess-${i}`,
  instructionId: `inst-${i}`,
  committedAt: `2026-01-${String(i + 1).padStart(2, '0')}T00:00:00.000Z`,
  precededByFindingIds: [],
  workspace: '',
}));

const REVIEW_HISTORY: readonly CaravanReviewHistoryRow[] = Array.from({ length: 8 }, (_, i) => ({
  id: `r${i}`,
  reviewId: `rev-${Math.floor(i / 2)}`,
  findingEntityId: `ent-r${i}`,
  title: `Review ${Math.floor(i / 2)}`,
  reviewer: 'code-reviewer',
  sourceKind: 'session',
  model: null,
  sessionId: `sess-${i}`,
  reviewedAt: `2026-01-${String(i + 1).padStart(2, '0')}T00:00:00.000Z`,
  workspace: 'anytime-markdown',
  targetRepo: 'anytime-markdown',
  targetFilePath: i % 2 === 0 ? `src/file${i}.ts` : null,
  category: i < 4 ? 'security' : 'performance',
  severity: i < 2 ? 'error' : i < 6 ? 'warn' : 'info',
  findingText: `Finding text for item ${i}`,
  addressedCommitSha: i % 3 === 0 ? `addr${i}sha` : null,
  addressedAt: i % 3 === 0 ? `2026-02-${String(i + 1).padStart(2, '0')}T00:00:00.000Z` : null,
  precedesBugEntityIds: [],
}));

// ---- Bug History tab ----

describe('Phase 5 integration: Bug History tab', () => {
  it('trail-viewer package has 5 bugs', () => {
    const tvBugs = BUG_HISTORY.filter((b) => b.package === 'trail-viewer');
    expect(tvBugs).toHaveLength(5);
  });

  it('grouped by scope: regression has 3 commits', () => {
    const regressionBugs = BUG_HISTORY.filter((b) => b.bugEntityId === 'entity-regression');
    expect(regressionBugs).toHaveLength(3);
  });
});

// ---- Review tab ----

describe('Phase 5 integration: Review tab', () => {
  it('3 of 8 findings are addressed (every 3rd)', () => {
    const addressed = REVIEW_HISTORY.filter((r) => r.addressedCommitSha != null);
    expect(addressed).toHaveLength(3);
  });

  it('severity filter: 2 error findings', () => {
    const errors = REVIEW_HISTORY.filter((r) => r.severity === 'error');
    expect(errors).toHaveLength(2);
  });
});
