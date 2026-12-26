import { act, renderHook, waitFor } from '@testing-library/react';

import { useThemeMode } from '../app/components/useThemeMode';

const applyTrailThemeVars = jest.fn();
jest.mock('@anytime-markdown/trail-viewer', () => ({
  applyTrailThemeVars: (isDark: boolean) => applyTrailThemeVars(isDark),
}));

const STORAGE_KEY = 'anytime-trail-theme-mode';

function mockOsDark(matches: boolean): void {
  Object.defineProperty(window, 'matchMedia', {
    configurable: true,
    value: () => ({ matches, addEventListener: jest.fn(), removeEventListener: jest.fn() }),
  });
}

describe('useThemeMode', () => {
  beforeEach(() => {
    window.localStorage.clear();
    applyTrailThemeVars.mockClear();
    document.documentElement.style.colorScheme = '';
  });

  it('保存が無ければ OS の設定に従う', async () => {
    mockOsDark(true);
    const { result } = renderHook(() => useThemeMode());
    await waitFor(() => expect(result.current.ready).toBe(true));
    expect(result.current.mode).toBe('dark');
    expect(document.documentElement.style.colorScheme).toBe('dark');
  });

  it('保存した値は OS の設定より優先する', async () => {
    mockOsDark(true);
    window.localStorage.setItem(STORAGE_KEY, 'light');
    const { result } = renderHook(() => useThemeMode());
    await waitFor(() => expect(result.current.ready).toBe(true));
    expect(result.current.mode).toBe('light');
  });

  it('指定した値は、保存した値と OS の設定より優先する', async () => {
    mockOsDark(false);
    window.localStorage.setItem(STORAGE_KEY, 'light');
    const { result } = renderHook(() => useThemeMode('dark'));
    await waitFor(() => expect(result.current.ready).toBe(true));
    expect(result.current.mode).toBe('dark');
  });

  it('切り替えると保存し、配色の変数を選んだモードで与える', async () => {
    mockOsDark(false);
    const { result } = renderHook(() => useThemeMode());
    await waitFor(() => expect(applyTrailThemeVars).toHaveBeenLastCalledWith(false));

    act(() => result.current.toggle());

    expect(result.current.mode).toBe('dark');
    expect(window.localStorage.getItem(STORAGE_KEY)).toBe('dark');
    await waitFor(() => expect(applyTrailThemeVars).toHaveBeenLastCalledWith(true));
  });

  it('保存された値が不正なら OS の設定に従う', async () => {
    mockOsDark(false);
    window.localStorage.setItem(STORAGE_KEY, 'sepia');
    const { result } = renderHook(() => useThemeMode());
    await waitFor(() => expect(result.current.ready).toBe(true));
    expect(result.current.mode).toBe('light');
  });
});
