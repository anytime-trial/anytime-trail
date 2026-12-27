import type { VanillaViewHandle, VanillaViewHandle as ChartHandle } from '../../../shared/vanillaIsland';
import type { AnalyticsData } from '../../../domain/parser/types';
import type { QualityMetrics } from '@anytime-markdown/trail-activity/domain/metrics';
import type { TrailRelease } from '@anytime-markdown/trail-activity/domain';
import { fmtNum, fmtTokens, fmtUsd } from '../../../domain/analytics/formatters';
import { formatDoraValue } from '../widgets/doraValueDisplay';
import { mountCyclingCard } from '../widgets/cyclingCard';
import { OVERVIEW_CARD_SIZING, applyCardShell } from '../widgets/overviewCardShell';
import type { VanillaMetricItem } from '../widgets/cyclingCard';

export interface OverviewCardsProps {
  totals: AnalyticsData['totals'];
  sessions?: readonly import('../../../domain/parser/types').TrailSession[];
  qualityMetrics?: QualityMetrics | null;
  releases?: readonly TrailRelease[];
  cardSx: { bgcolor: string; border: string; borderRadius: string };
  doraColors: Readonly<Record<string, string>>;
  t: (k: string) => string;
}

function fmtMinutes(minutes: number): string {
  return `${Math.round(minutes)}`;
}

function makeDeltaText(deltaPct: number): string {
  let arrow: '↑' | '↓' | '→';
  if (deltaPct > 0) {
    arrow = '↑';
  } else if (deltaPct < 0) {
    arrow = '↓';
  } else {
    arrow = '→';
  }
  return `${arrow} ${Math.abs(deltaPct).toFixed(1)}%`;
}

type DeltaColor = 'success.main' | 'error.main' | 'text.secondary';

/** 前期間からの増減の表示。比較できる値が無ければ undefined。 */
function makeDelta(
  deltaPct: number | null | undefined,
  increaseColor: DeltaColor,
  decreaseColor: DeltaColor,
): { text: string; color: DeltaColor } | undefined {
  if (deltaPct == null) return undefined;
  let color: DeltaColor = 'text.secondary';
  if (deltaPct > 0) color = increaseColor;
  else if (deltaPct < 0) color = decreaseColor;
  return { text: makeDeltaText(deltaPct), color };
}

function releaseTimeLevelOf(minutes: number): 'elite' | 'high' | 'medium' | 'low' {
  if (minutes < 30) return 'elite';
  if (minutes < 60) return 'high';
  return minutes < 120 ? 'medium' : 'low';
}

const DORA_ID_KEYS: Record<string, string> = {
  deploymentFrequency: 'metrics.deploymentFrequency.name',
  leadTimePerLoc: 'metrics.leadTimePerLoc.name',
  tokensPerLoc: 'metrics.tokensPerLoc.name',
  aiFirstTrySuccessRate: 'metrics.aiFirstTrySuccessRate.name',
  changeFailureRate: 'metrics.changeFailureRate.name',
  meanTimeToRecovery: 'metrics.meanTimeToRecovery.name',
};

const DORA_DESCRIPTION_KEYS: Record<string, string> = {
  deploymentFrequency: 'metrics.deploymentFrequency.description',
  leadTimePerLoc: 'metrics.leadTimePerLoc.description',
  tokensPerLoc: 'metrics.tokensPerLoc.description',
  aiFirstTrySuccessRate: 'metrics.aiFirstTrySuccessRate.description',
  changeFailureRate: 'metrics.changeFailureRate.description',
  meanTimeToRecovery: 'metrics.meanTimeToRecovery.description',
};

const LEVEL_LABELS: Record<string, string> = {
  elite: 'Elite',
  high: 'High',
  medium: 'Medium',
  low: 'Low',
};

export function mountOverviewCards(
  container: HTMLElement,
  props: OverviewCardsProps,
): VanillaViewHandle<OverviewCardsProps> {
  const root = document.createElement('div');
  root.style.cssText = 'display:flex;gap:16px;flex-wrap:wrap;';
  container.appendChild(root);

  let usageIdx = 0;
  let cyclingHandle: ChartHandle<import('../widgets/cyclingCard').CyclingCardProps> | null = null;

  function buildUsageCards(p: OverviewCardsProps): VanillaMetricItem[] {
    const totals = p.totals;
    const totalTokens =
      totals.inputTokens +
      totals.outputTokens +
      totals.cacheReadTokens +
      totals.cacheCreationTokens;

    const { comparison } = totals;
    return [
      {
        label: p.t('analytics.linesAdded'),
        value: fmtNum(totals.totalLinesAdded),
        tooltip: p.t('analytics.linesAdded.description'),
        delta: makeDelta(comparison?.loc?.deltaPct, 'success.main', 'error.main'),
      },
      {
        label: p.t('analytics.totalLoc'),
        value: fmtNum(totals.totalLoc),
        tooltip: p.t('analytics.totalLoc.description'),
      },
      {
        label: p.t('analytics.totalTokens'),
        value: fmtTokens(totalTokens),
        tooltip: p.t('analytics.totalTokens.description'),
        delta: makeDelta(comparison?.tokens?.deltaPct, 'error.main', 'success.main'),
      },
      {
        label: p.t('analytics.estimatedCost'),
        value: fmtUsd(totals.estimatedCostUsd),
        tooltip: p.t('analytics.estimatedCost.description'),
        delta: makeDelta(comparison?.cost?.deltaPct, 'error.main', 'success.main'),
      },
      {
        label: p.t('analytics.totalCommits'),
        value: fmtNum(totals.totalCommits),
        tooltip: p.t('analytics.totalCommits.description'),
        delta: makeDelta(comparison?.commits?.deltaPct, 'success.main', 'error.main'),
      },
      {
        label: p.t('analytics.totalSessions'),
        value: fmtNum(totals.sessions),
        tooltip: p.t('analytics.totalSessions.description'),
        delta: makeDelta(comparison?.sessions?.deltaPct, 'success.main', 'error.main'),
      },
    ];
  }

  function renderDoraCard(
    doraContainer: HTMLElement,
    card: {
      primary: string;
      suffix?: string;
      unit?: string;
      label: string;
      tooltip?: string;
      badge?: { label: string; color: string };
      delta?: { text: string; color: string };
    },
    p: OverviewCardsProps,
  ): void {
    doraContainer.innerHTML = '';
    applyCardShell(doraContainer, p.cardSx, OVERVIEW_CARD_SIZING, ['text-align:center']);

    // Header
    const header = document.createElement('div');
    header.style.cssText = 'display:flex;align-items:center;margin-bottom:4px;gap:4px;';

    const labelEl = document.createElement('span');
    labelEl.style.cssText =
      'font-size:0.75rem;color:var(--am-color-text-secondary);text-align:left;';
    labelEl.textContent = card.label;
    header.appendChild(labelEl);

    if (card.tooltip) {
      const tip = document.createElement('span');
      tip.title = card.tooltip;
      tip.textContent = '?';
      tip.style.cssText =
        'cursor:help;flex-shrink:0;display:inline-flex;align-items:center;justify-content:center;box-sizing:border-box;width:14px;height:14px;border:1px solid currentColor;border-radius:50%;color:var(--am-color-text-secondary);font-size:9px;line-height:1;';
      header.appendChild(tip);
    }
    doraContainer.appendChild(header);

    // Value area
    const valueArea = document.createElement('div');
    valueArea.style.cssText =
      'flex:1;display:flex;align-items:center;justify-content:center;';

    const inner = document.createElement('div');
    inner.style.cssText =
      'display:flex;align-items:baseline;gap:8px;flex-wrap:wrap;justify-content:center;';

    const valueEl = document.createElement('span');
    valueEl.style.cssText = 'font-size:1.5rem;font-weight:600;';
    valueEl.textContent = card.primary;
    if (card.suffix) {
      const suffixEl = document.createElement('span');
      suffixEl.style.cssText = 'font-size:0.45em;font-weight:inherit;';
      suffixEl.textContent = card.suffix;
      valueEl.appendChild(suffixEl);
    }
    inner.appendChild(valueEl);

    if (card.unit) {
      const unitEl = document.createElement('span');
      unitEl.style.cssText = 'font-size:0.75rem;color:var(--am-color-text-secondary);';
      unitEl.textContent = card.unit;
      inner.appendChild(unitEl);
    }

    if (card.badge) {
      const badge = document.createElement('span');
      badge.style.cssText = `background-color:${card.badge.color};color:#fff;font-weight:700;font-size:10px;padding:2px 6px;border-radius:10px;display:inline-flex;align-items:center;`;
      badge.textContent = card.badge.label;
      inner.appendChild(badge);
    }

    valueArea.appendChild(inner);
    doraContainer.appendChild(valueArea);

    // Footer
    const footer = document.createElement('div');
    footer.style.cssText =
      'min-height:32px;display:flex;align-items:center;justify-content:center;';

    if (card.delta) {
      const deltaEl = document.createElement('span');
      deltaEl.style.cssText = `font-size:0.75rem;color:${card.delta.color};`;
      deltaEl.textContent = card.delta.text;
      footer.appendChild(deltaEl);
    }
    doraContainer.appendChild(footer);
  }

  function buildDoraCards(p: OverviewCardsProps): Array<{
    primary: string;
    suffix?: string;
    unit?: string;
    label: string;
    tooltip?: string;
    badge?: { label: string; color: string };
    delta?: { text: string; color: string };
  }> {
    const result: ReturnType<typeof buildDoraCards> = [];

    if (p.qualityMetrics) {
      for (const m of Object.values(p.qualityMetrics.metrics)) {
        if (m.sampleSize <= 0 || m.id === 'leadTimePerLoc' || m.id === 'deploymentFrequency') {
          continue;
        }
        const formatted = formatDoraValue(m);
        result.push({
          primary: formatted.primary,
          suffix: formatted.suffix,
          unit: formatted.unit,
          label: p.t((DORA_ID_KEYS[m.id] ?? m.id) as Parameters<typeof p.t>[0]),
          tooltip: DORA_DESCRIPTION_KEYS[m.id]
            ? p.t(DORA_DESCRIPTION_KEYS[m.id] as Parameters<typeof p.t>[0])
            : undefined,
          badge: m.level
            ? { label: LEVEL_LABELS[m.level] ?? m.level, color: p.doraColors[m.level] ?? '#888' }
            : undefined,
          delta: makeDelta(m.comparison?.deltaPct, 'success.main', 'error.main'),
        });
      }
    }

    const measuredReleases = [...(p.releases ?? [])]
      .filter((r) => r.releaseTimeMin != null && r.releaseTimeMin > 0)
      .sort(
        (a, b) => new Date(b.releasedAt).getTime() - new Date(a.releasedAt).getTime(),
      );
    const currentAvgMin = measuredReleases[0]?.releaseTimeMin ?? null;
    const previousAvgMin = measuredReleases[1]?.releaseTimeMin ?? null;
    const releaseTimeDeltaPct =
      currentAvgMin != null && previousAvgMin != null && previousAvgMin > 0
        ? ((currentAvgMin - previousAvgMin) / previousAvgMin) * 100
        : null;
    if (currentAvgMin != null) {
      const releaseTimeLevel = releaseTimeLevelOf(currentAvgMin);
      result.push({
        primary: fmtMinutes(currentAvgMin),
        suffix: undefined,
        unit: 'min',
        label: p.t('releases.releaseTimeMin'),
        tooltip: p.t('releases.releaseTimeMin.description'),
        badge: {
          label: LEVEL_LABELS[releaseTimeLevel] ?? releaseTimeLevel,
          color: p.doraColors[releaseTimeLevel] ?? '#888',
        },
        delta: makeDelta(releaseTimeDeltaPct, 'error.main', 'success.main'),
      });
    }

    return result;
  }

  function mount(p: OverviewCardsProps): void {
    root.innerHTML = '';

    // Usage cycling card は外側ラッパーを挟まず、mountCyclingCard が作る root を
    // 行の直接の子にする。ラッパーへ寸法・内側へ装飾と分散させると、装飾を持つ要素が
    // 高さを持たず DORA カードと揃わなくなる（外殻は applyOverviewCardShell に一元化）。
    // DORA カードより先に append することで行内の描画順（使用量が先頭）を保つ。
    const usageCards = buildUsageCards(p);
    if (cyclingHandle) {
      cyclingHandle.destroy();
    }
    const cycle = (): void => {
      usageIdx = (usageIdx + 1) % usageCards.length;
      cyclingHandle?.update({
        groupName: p.t('analytics.groupUsage'),
        items: usageCards,
        index: usageIdx,
        onCycle: cycle,
        cardSx: p.cardSx,
        sizing: OVERVIEW_CARD_SIZING,
      });
    };
    cyclingHandle = mountCyclingCard(root, {
      groupName: p.t('analytics.groupUsage'),
      items: usageCards,
      index: usageIdx,
      onCycle: cycle,
      cardSx: p.cardSx,
      sizing: OVERVIEW_CARD_SIZING,
    });

    // DORA cards
    const doraCards = buildDoraCards(p);
    for (const card of doraCards) {
      const doraEl = document.createElement('div');
      root.appendChild(doraEl);
      renderDoraCard(doraEl, card, p);
    }
  }

  mount(props);

  return {
    update(newProps: OverviewCardsProps) {
      mount(newProps);
    },
    destroy() {
      cyclingHandle?.destroy();
      cyclingHandle = null;
      root.remove();
    },
  };
}
