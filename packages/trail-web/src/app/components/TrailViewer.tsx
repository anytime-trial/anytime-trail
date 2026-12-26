'use client';

import type { DocLink } from '@anytime-markdown/trail-activity/c4';
import { applyTrailThemeVars, TrailViewerApp } from '@anytime-markdown/trail-viewer';
import { useCallback, useEffect } from 'react';

import type { Locale } from '../../lib/viewerParams';

/**
 * Trail Viewer のラッパー。
 * 共通の TrailViewerApp に、同じアプリの API ルート（serverUrl=''）を渡す。
 */
export function TrailViewer({
  locale,
  isDark,
  containerHeight,
  initialTab,
  initialC4Level,
}: Readonly<{
  locale: Locale;
  isDark: boolean;
  containerHeight: string;
  initialTab?: number;
  initialC4Level?: number;
}>) {
  // vanilla UI（ui-core）の --am-color-* を注入する
  useEffect(() => {
    applyTrailThemeVars(isDark);
  }, [isDark]);

  // ドキュメントは GitHub の該当ファイルを新しいタブで開く。転送先はサーバーが組み立てる
  const handleDocLinkClick = useCallback((doc: DocLink) => {
    window.open(
      `/api/docs/open?path=${encodeURIComponent(doc.path)}`,
      '_blank',
      'noopener,noreferrer',
    );
  }, []);

  return (
    <TrailViewerApp
      serverUrl=""
      isDark={isDark}
      locale={locale}
      containerHeight={containerHeight}
      onDocLinkClick={handleDocLinkClick}
      initialTab={initialTab}
      initialC4Level={initialC4Level}
      disableWebSocket
    />
  );
}
