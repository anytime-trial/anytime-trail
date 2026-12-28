/**
 * Vanilla panel view smoke tests.
 * All tests run in jsdom. canvas.getContext returns null and <anytime-chart>
 * won't register — panels that depend on them are guarded by existence checks.
 */
import { mountActivityTrendPanel } from '../../../../views/c4/panels/activityTrendPanel';
import type { ActivityTrendPanelProps } from '../../../../views/c4/panels/activityTrendPanel';

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

function makeContainer(): HTMLElement {
  const el = document.createElement('div');
  document.body.appendChild(el);
  return el;
}

function cleanup(el: HTMLElement): void {
  el.remove();
}

const t = (key: string): string => key;

const baseColors = {
  border: '#ccc',
  text: '#111',
  textSecondary: '#555',
  textMuted: '#999',
};

// ---------------------------------------------------------------------------
// ActivityTrendPanel
// ---------------------------------------------------------------------------

describe('mountActivityTrendPanel', () => {
  const baseProps: ActivityTrendPanelProps = {
    elementId: 'elem-1',
    period: '30d',
    onPeriodChange: jest.fn(),
    spec: null,
    legendItems: [{ label: 'Commits', color: '#4caf50' }],
    loading: false,
    error: null,
    isDark: false,
    t,
  };

  it('mounts without error', () => {
    const container = makeContainer();
    const handle = mountActivityTrendPanel(container, baseProps);
    expect(container.querySelector('div')).not.toBeNull();
    handle.destroy();
    cleanup(container);
  });

  it('shows title from t()', () => {
    const container = makeContainer();
    const handle = mountActivityTrendPanel(container, baseProps);
    expect(container.textContent).toContain('c4.trend.title');
    handle.destroy();
    cleanup(container);
  });

  it('shows legend items', () => {
    const container = makeContainer();
    const handle = mountActivityTrendPanel(container, baseProps);
    expect(container.textContent).toContain('Commits');
    handle.destroy();
    cleanup(container);
  });

  it('shows loading text when loading and no spec', () => {
    const container = makeContainer();
    const handle = mountActivityTrendPanel(container, { ...baseProps, loading: true, spec: null });
    expect(container.textContent).toContain('c4.trend.loading');
    handle.destroy();
    cleanup(container);
  });

  it('shows error message', () => {
    const container = makeContainer();
    const handle = mountActivityTrendPanel(container, { ...baseProps, error: 'network error' });
    expect(container.textContent).toContain('network error');
    handle.destroy();
    cleanup(container);
  });

  it('update changes period select', () => {
    const container = makeContainer();
    const handle = mountActivityTrendPanel(container, baseProps);
    handle.update({ ...baseProps, period: '7d' });
    handle.destroy();
    cleanup(container);
  });

  it('destroy removes root', () => {
    const container = makeContainer();
    const handle = mountActivityTrendPanel(container, baseProps);
    handle.destroy();
    expect(container.childNodes.length).toBe(0);
    cleanup(container);
  });
});
