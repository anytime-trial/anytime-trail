'use client';

import { useSearchParams } from 'next/navigation';

import { type Locale, parseNonNegativeInt } from '../../lib/viewerParams';
import { LazyTrailViewer } from './LazyTrailViewer';
import { MESSAGES } from './messages';
import { SiteHeader } from './SiteHeader';
import { TrailErrorBoundary } from './TrailErrorBoundary';
import { TrailViewerSkeleton } from './TrailViewerSkeleton';
import { useThemeMode } from './useThemeMode';

const VIEWER_HEIGHT = 'calc(100vh - var(--trail-header-height))';

/** ヘッダー付きの画面（`/` と `/en`）。 */
export function TrailScreen({ locale }: Readonly<{ locale: Locale }>) {
  const searchParams = useSearchParams();
  const { mode, ready, toggle } = useThemeMode();
  const messages = MESSAGES[locale];
  const query = searchParams.toString();

  return (
    <>
      <SiteHeader
        locale={locale}
        mode={mode}
        search={query ? `?${query}` : ''}
        messages={messages}
        onToggleTheme={toggle}
      />
      <main>
        {ready ? (
          <TrailErrorBoundary height={VIEWER_HEIGHT} messages={messages}>
            <div style={{ height: VIEWER_HEIGHT }}>
              <LazyTrailViewer
                locale={locale}
                isDark={mode === 'dark'}
                containerHeight={VIEWER_HEIGHT}
                initialTab={parseNonNegativeInt(searchParams.get('tab'))}
                initialC4Level={parseNonNegativeInt(searchParams.get('c4level'))}
              />
            </div>
          </TrailErrorBoundary>
        ) : (
          <TrailViewerSkeleton height={VIEWER_HEIGHT} label={messages.loading} />
        )}
      </main>
    </>
  );
}
