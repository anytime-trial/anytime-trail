/**
 * Metric / quality visualization colors — mode-independent.
 * Used by OverlayLegend, ActivityTrendChart, and related components.
 */

// ---------------------------------------------------------------------------
// Threshold colors (good / middle / bad)
// ---------------------------------------------------------------------------

export const COVERAGE_HIGH = '#2e7d32';
export const COVERAGE_MID  = '#f9a825';
export const COVERAGE_LOW  = '#c62828';

/** Used as a "zero" / "search" reference color in DSM and complexity legends. */
export const METRIC_LEGEND_BLUE = '#1565c0';

// ---------------------------------------------------------------------------
// Activity trend chart series colors
// ---------------------------------------------------------------------------

export const ACTIVITY_TREND_COLORS = {
  dark: {
    commit: '#E8A012',
    read:   '#7AB8FF',
    write:  '#76C893',
    defect: '#FF8A80',
  },
  light: {
    commit: '#3D4A52',
    read:   '#1565C0',
    write:  '#2E7D32',
    defect: '#C62828',
  },
} as const;
