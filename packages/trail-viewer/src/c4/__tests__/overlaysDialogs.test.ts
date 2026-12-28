/**
 * Tests for vanilla DOM views:
 * - mountDefectRiskControls
 */
import { mountDefectRiskControls } from '../../views/c4/overlays/defectRiskControls';

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

function makeContainer(): HTMLElement {
  const div = document.createElement('div');
  document.body.appendChild(div);
  return div;
}

function cleanup(container: HTMLElement): void {
  container.remove();
}

// ---------------------------------------------------------------------------
// DefectRiskControls
// ---------------------------------------------------------------------------

describe('mountDefectRiskControls', () => {
  it('mounts and renders a switch element', () => {
    const container = makeContainer();
    const onChange = jest.fn();

    const handle = mountDefectRiskControls(container, {
      value: { enabled: false, windowDays: 30, halfLifeDays: 10 },
      onChange,
      resultCount: 0,
      loading: false,
      labelWindow: '期間',
      labelHalfLife: '半減期',
      labelCalculating: '計算中...',
      labelOff: 'OFF',
    });

    // Root group rendered
    const group = container.querySelector('[role="group"]');
    expect(group).toBeTruthy();

    // Switch input rendered
    const switchInput = container.querySelector('input[type="checkbox"]');
    expect(switchInput).toBeTruthy();

    // Status text shows OFF when disabled
    const statusEl = container.querySelector('[aria-live="polite"]');
    expect(statusEl?.textContent).toBe('OFF');

    handle.destroy();
    cleanup(container);
  });

  it('update reflects new value', () => {
    const container = makeContainer();
    const onChange = jest.fn();

    const handle = mountDefectRiskControls(container, {
      value: { enabled: false, windowDays: 30, halfLifeDays: 10 },
      onChange,
      resultCount: 0,
      loading: false,
      labelWindow: '期間',
      labelHalfLife: '半減期',
      labelCalculating: '計算中...',
      labelOff: 'OFF',
    });

    handle.update({
      value: { enabled: true, windowDays: 90, halfLifeDays: 30 },
      onChange,
      resultCount: 5,
      loading: false,
      labelWindow: '期間',
      labelHalfLife: '半減期',
      labelCalculating: '計算中...',
      labelOff: 'OFF',
    });

    const statusEl = container.querySelector('[aria-live="polite"]');
    expect(statusEl?.textContent).toBe('5 files');

    handle.destroy();
    cleanup(container);
  });

  it('destroy removes root element', () => {
    const container = makeContainer();
    const handle = mountDefectRiskControls(container, {
      value: { enabled: false, windowDays: 30, halfLifeDays: 10 },
      onChange: jest.fn(),
      resultCount: 0,
      loading: false,
      labelWindow: '期間',
      labelHalfLife: '半減期',
      labelCalculating: '計算中...',
      labelOff: 'OFF',
    });

    handle.destroy();
    const group = container.querySelector('[role="group"]');
    expect(group).toBeNull();
    cleanup(container);
  });
});
