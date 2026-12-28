import { detectCycles } from '../dsm/detectCycles';
import type { DsmMatrix } from '../dsm/types';
import type { CoverageMatrix, ComplexityMatrix, MetricOverlay, ComplexityClass } from '../types';
import type { HotspotMap } from '../../hotspot/types';
import type { LayerMatrix } from './buildLayerMatrix';
import type { ArchitectureLayer } from '../../codeGraph';

// ─── Color constants ──────────────────────────────────────────────────────────

const COLOR_HIGH_PCT = '#2e7d32';   // >=80%
const COLOR_MID_PCT  = '#f9a825';   // 50-79%
const COLOR_LOW_PCT  = '#c62828';   // <50%
const COLOR_NO_DATA  = '#616161';   // データなし

const COLOR_CYCLIC    = '#c62828';
const COLOR_NO_CYCLIC = '#2e7d32';

const COMPLEXITY_COLORS: Record<ComplexityClass, string> = {
  'low-complexity':  '#2e7d32',
  'search-only':     '#1565c0',
  'multi-file-edit': '#f9a825',
  'high-complexity': '#c62828',
};

// ─── Helpers ──────────────────────────────────────────────────────────────────

function coverageHeatColor(pct: number): string {
  if (pct >= 80) return COLOR_HIGH_PCT;
  if (pct >= 50) return COLOR_MID_PCT;
  return COLOR_LOW_PCT;
}

/** 0〜1 の t で青(min)→赤(max) を線形補間する */
export function interpolateDsmColor(t: number): string {
  // blue #1565c0 → red #c62828
  const r = Math.round(0x15 + (0xc6 - 0x15) * t);
  const g = Math.round(0x65 + (0x28 - 0x65) * t);
  const b = Math.round(0xc0 + (0x28 - 0xc0) * t);
  return `#${r.toString(16).padStart(2, '0')}${g.toString(16).padStart(2, '0')}${b.toString(16).padStart(2, '0')}`;
}

// ─── Main ─────────────────────────────────────────────────────────────────────

function defectRiskHeatColor(score: number): string {
  if (score >= 0.7) return '#c62828';
  if (score >= 0.35) return '#f9a825';
  return '#2e7d32';
}

/**
 * 属人度（0-1）で 緑(分散)→黄→赤(属人化) を返す。
 * 閾値は defect risk と揃えず、0.8 以上（主著者が 8 割）を危険域とする。
 */
function busFactorHeatColor(score: number): string {
  if (score >= 0.8) return '#c62828';
  if (score >= 0.6) return '#f9a825';
  return '#2e7d32';
}

const HOTSPOT_FREQ_BASE = { r: 232, g: 160, b: 18 } as const; // amber #E8A012
const HOTSPOT_RISK_BASE = { r: 232, g: 80, b: 28 } as const;  // red-orange #E8501C

function hotspotColor(t: number, base: { r: number; g: number; b: number }): string {
  const clamped = Math.max(0, Math.min(1, t));
  // alpha ≈ 0.10 (cold) → 1.0 (hot)
  const alpha = 0.1 + clamped * 0.9;
  return `rgba(${base.r}, ${base.g}, ${base.b}, ${alpha.toFixed(3)})`;
}

function computeHotspotColorMap(
  overlay: 'hotspot-frequency' | 'hotspot-risk',
  hotspotMap: HotspotMap,
): Map<string, string> {
  const map = new Map<string, string>();
  const base = overlay === 'hotspot-risk' ? HOTSPOT_RISK_BASE : HOTSPOT_FREQ_BASE;
  for (const [elementId, entry] of hotspotMap) {
    const value = overlay === 'hotspot-risk' ? entry.risk : entry.churnNorm;
    map.set(elementId, hotspotColor(value, base));
  }
  return map;
}

function computeCoverageColorMap(
  overlay: 'coverage-lines' | 'coverage-branches' | 'coverage-functions',
  coverageMatrix: CoverageMatrix,
): Map<string, string> {
  let field: 'lines' | 'branches' | 'functions';
  if (overlay === 'coverage-lines') {
    field = 'lines';
  } else if (overlay === 'coverage-branches') {
    field = 'branches';
  } else {
    field = 'functions';
  }
  const map = new Map<string, string>();
  for (const entry of coverageMatrix.entries) {
    const metric = entry[field];
    map.set(entry.elementId, metric.total > 0 ? coverageHeatColor(metric.pct) : COLOR_NO_DATA);
  }
  return map;
}

function computeDsmOutInColorMap(overlay: 'dsm-out' | 'dsm-in', dsmMatrix: DsmMatrix): Map<string, string> {
  const counts = dsmMatrix.nodes.map((_node, i) => {
    if (overlay === 'dsm-out') {
      return dsmMatrix.adjacency[i].reduce((s: number, v: number) => s + (v > 0 ? 1 : 0), 0);
    }
    return dsmMatrix.adjacency.reduce((s: number, row: readonly number[]) => s + (row[i] > 0 ? 1 : 0), 0);
  });
  const maxCount = Math.max(...counts, 1);
  const map = new Map<string, string>();
  for (let i = 0; i < dsmMatrix.nodes.length; i++) {
    map.set(dsmMatrix.nodes[i].id, interpolateDsmColor(counts[i] / maxCount));
  }
  return map;
}

function computeDsmCyclicColorMap(dsmMatrix: DsmMatrix): Map<string, string> {
  const nodeIds = dsmMatrix.nodes.map((n) => n.id);
  const sccs = detectCycles(dsmMatrix.adjacency, nodeIds);
  const cyclic = new Set<string>();
  for (const scc of sccs) {
    for (const id of scc) cyclic.add(id);
  }
  const map = new Map<string, string>();
  for (const node of dsmMatrix.nodes) {
    map.set(node.id, cyclic.has(node.id) ? COLOR_CYCLIC : COLOR_NO_CYCLIC);
  }
  return map;
}

// ─── Per-overlay color maps ───────────────────────────────────────────────────

function computeComplexityColorMap(
  overlay: 'edit-complexity-most' | 'edit-complexity-highest',
  complexityMatrix: ComplexityMatrix,
): Map<string, string> {
  const field = overlay === 'edit-complexity-most' ? 'mostFrequent' : 'highest';
  const map = new Map<string, string>();
  for (const entry of complexityMatrix.entries) {
    map.set(entry.elementId, COMPLEXITY_COLORS[entry[field]]);
  }
  return map;
}

function computeDefectRiskColorMap(
  defectRiskMap: ReadonlyMap<string, number>,
): Map<string, string> {
  const map = new Map<string, string>();
  for (const [elementId, score] of defectRiskMap) {
    map.set(elementId, defectRiskHeatColor(score));
  }
  return map;
}

function computeBusFactorColorMap(
  busFactorMap: ReadonlyMap<string, number>,
): Map<string, string> {
  const map = new Map<string, string>();
  for (const [elementId, score] of busFactorMap) {
    map.set(elementId, busFactorHeatColor(score));
  }
  return map;
}

// 層の色はテーマ依存のため呼び出し側（trail-viewer）から layerColors を受け取る。
function computeLayerColorMap(
  layerMatrix: LayerMatrix,
  layerColors: Readonly<Record<ArchitectureLayer, string>>,
): Map<string, string> {
  const map = new Map<string, string>();
  for (const [elementId, layer] of Object.entries(layerMatrix)) {
    map.set(elementId, layerColors[layer]);
  }
  return map;
}

// ─── Overlay dispatch ─────────────────────────────────────────────────────────

/**
 * overlay の色決定に使う入力一式。
 * 引数が多いため、分岐グループへは 1 オブジェクトに束ねて渡す。
 */
interface ColorMapInputs {
  coverageMatrix: CoverageMatrix | null;
  dsmMatrix: DsmMatrix | null;
  complexityMatrix: ComplexityMatrix | null;
  defectRiskMap: ReadonlyMap<string, number> | null;
  hotspotMap: HotspotMap | null;
  layerMatrix: LayerMatrix | null;
  layerColors: Readonly<Record<ArchitectureLayer, string>> | null;
  busFactorMap: ReadonlyMap<string, number> | null;
}

/** 元になる行列が無い overlay は空 Map へ縮退する（元の `matrix ? build : new Map()` と同一）。 */
function mapOrEmpty<T>(
  input: T | null,
  build: (value: T) => Map<string, string>,
): Map<string, string> {
  return input ? build(input) : new Map();
}

/**
 * グラフ構造系 overlay（none / coverage / DSM / 編集複雑度）を担当する。
 * どれにも該当しなければ null を返し、呼び出し側が次のグループへ委ねる。
 */
function computeGraphOverlayColorMap(
  overlay: MetricOverlay,
  inputs: ColorMapInputs,
): Map<string, string> | null {
  if (overlay === 'none') return new Map();

  // ── Coverage ──
  if (overlay === 'coverage-lines' || overlay === 'coverage-branches' || overlay === 'coverage-functions') {
    return mapOrEmpty(inputs.coverageMatrix, (m) => computeCoverageColorMap(overlay, m));
  }

  // ── DSM out/in ──
  if (overlay === 'dsm-out' || overlay === 'dsm-in') {
    return mapOrEmpty(inputs.dsmMatrix, (m) => computeDsmOutInColorMap(overlay, m));
  }

  // ── DSM cyclic ──
  if (overlay === 'dsm-cyclic') {
    return mapOrEmpty(inputs.dsmMatrix, computeDsmCyclicColorMap);
  }

  // ── Complexity ──
  if (overlay === 'edit-complexity-most' || overlay === 'edit-complexity-highest') {
    return mapOrEmpty(inputs.complexityMatrix, (m) => computeComplexityColorMap(overlay, m));
  }

  return null;
}

/**
 * スコア系 overlay（欠陥リスク / 属人度）を担当する。
 * どれにも該当しなければ null を返し、呼び出し側が次のグループへ委ねる。
 */
function computeScoreOverlayColorMap(
  overlay: MetricOverlay,
  inputs: ColorMapInputs,
): Map<string, string> | null {
  // ── Defect Risk ──
  if (overlay === 'defect-risk') {
    return mapOrEmpty(inputs.defectRiskMap, computeDefectRiskColorMap);
  }

  // ── Bus Factor（属人度。高いほど「その人しか触っていない」） ──
  if (overlay === 'bus-factor') {
    return mapOrEmpty(inputs.busFactorMap, computeBusFactorColorMap);
  }

  return null;
}

/**
 * 変更頻度・アーキテクチャ系 overlay（hotspot / architecture-layer）を担当する。
 * どれにも該当しなければ null を返し、呼び出し側が空 Map へ落とす。
 */
function computeVolumeOverlayColorMap(
  overlay: MetricOverlay,
  inputs: ColorMapInputs,
): Map<string, string> | null {
  // ── Hotspot ──
  if (overlay === 'hotspot-frequency' || overlay === 'hotspot-risk') {
    return mapOrEmpty(inputs.hotspotMap, (m) => computeHotspotColorMap(overlay, m));
  }

  // ── Architecture: レイヤー（9 層・モジュール粒度）──
  if (overlay === 'architecture-layer') {
    if (!inputs.layerMatrix || !inputs.layerColors) return new Map();
    return computeLayerColorMap(inputs.layerMatrix, inputs.layerColors);
  }

  return null;
}

export function computeColorMap(
  overlay: MetricOverlay,
  coverageMatrix: CoverageMatrix | null,
  dsmMatrix: DsmMatrix | null,
  complexityMatrix: ComplexityMatrix | null,
  defectRiskMap: ReadonlyMap<string, number> | null = null,
  hotspotMap: HotspotMap | null = null,
  layerMatrix: LayerMatrix | null = null,
  layerColors: Readonly<Record<ArchitectureLayer, string>> | null = null,
  /** Phase 6 S5-B: 属人度スコア（0-1）。score 未判定の要素は含まれない */
  busFactorMap: ReadonlyMap<string, number> | null = null,
): Map<string, string> {
  const inputs: ColorMapInputs = {
    coverageMatrix,
    dsmMatrix,
    complexityMatrix,
    defectRiskMap,
    hotspotMap,
    layerMatrix,
    layerColors,
    busFactorMap,
  };

  // 判定順序は元の if 連鎖のまま（overlay 値はグループ間で重複しない）。
  return (
    computeGraphOverlayColorMap(overlay, inputs) ??
    computeScoreOverlayColorMap(overlay, inputs) ??
    computeVolumeOverlayColorMap(overlay, inputs) ??
    new Map()
  );
}
