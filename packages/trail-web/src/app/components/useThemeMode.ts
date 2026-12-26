'use client';

import { useCallback, useEffect, useState } from 'react';

import { parseThemeMode, type ThemeMode } from '../../lib/viewerParams';

const STORAGE_KEY = 'anytime-trail-theme-mode';

function readStored(): ThemeMode | undefined {
  try {
    return parseThemeMode(window.localStorage.getItem(STORAGE_KEY));
  } catch {
    // 第三者の iframe やプライベートモードでは localStorage が使えない。OS の設定へ落とす
    return undefined;
  }
}

function writeStored(mode: ThemeMode): void {
  try {
    window.localStorage.setItem(STORAGE_KEY, mode);
  } catch {
    // 保存できない環境では、この表示の間だけ切り替えが効く
  }
}

/**
 * ライトとダークの状態。
 * `forced` があればそれを使い、無ければ保存した値、OS の設定の順に決める。
 * サーバーでは決められないので、マウントの後に確定する（`ready`）。
 */
export function useThemeMode(forced?: ThemeMode): {
  mode: ThemeMode;
  ready: boolean;
  toggle: () => void;
} {
  const [mode, setMode] = useState<ThemeMode>('light');
  const [ready, setReady] = useState(false);

  useEffect(() => {
    const query = window.matchMedia('(prefers-color-scheme: dark)');
    const resolve = (): ThemeMode => forced ?? readStored() ?? (query.matches ? 'dark' : 'light');
    setMode(resolve());
    setReady(true);
    const onChange = () => setMode(resolve());
    query.addEventListener('change', onChange);
    return () => query.removeEventListener('change', onChange);
  }, [forced]);

  useEffect(() => {
    if (!ready) return;
    // ビューアを読み込む前の背景と文字色（Canvas / CanvasText）を、選んだモードに合わせる
    document.documentElement.style.colorScheme = mode;
    // --am-color-* はここで与える。ビューアの中で与えると、ビューアが例外で外れている間は
    // 切り替えが配色に効かない。関数はビューアと同じチャンクにあるので、遅延して読む
    let cancelled = false;
    void import('@anytime-markdown/trail-viewer')
      .then((m) => {
        if (!cancelled) m.applyTrailThemeVars(mode === 'dark');
      })
      .catch((error: unknown) => {
        console.error('[trail-web] failed to load theme variables', error);
      });
    return () => {
      cancelled = true;
    };
  }, [mode, ready]);

  const toggle = useCallback(() => {
    setMode((prev) => {
      const next: ThemeMode = prev === 'dark' ? 'light' : 'dark';
      writeStored(next);
      return next;
    });
  }, []);

  return { mode, ready, toggle };
}
