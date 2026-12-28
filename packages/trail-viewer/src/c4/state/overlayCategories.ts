import type { MetricOverlay } from '@anytime-markdown/trail-activity/c4';

export type OverlayCategory =
  | 'none'
  | 'coverage'
  | 'dsm'
  | 'edit-complexity'
  | 'risk'
  | 'hotspot'
  | 'architecture';

export const OVERLAY_CATEGORY_DEFAULTS: Record<Exclude<OverlayCategory, 'none'>, MetricOverlay> = {
  coverage: 'coverage-lines',
  dsm: 'dsm-cyclic',
  'edit-complexity': 'edit-complexity-most',
  risk: 'defect-risk',
  hotspot: 'hotspot-frequency',
  architecture: 'architecture-layer',
};
