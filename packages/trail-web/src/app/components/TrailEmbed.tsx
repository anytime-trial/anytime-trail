'use client';

import { useSearchParams } from 'next/navigation';

import { parseLocale, parseNonNegativeInt, parseThemeMode } from '../../lib/viewerParams';
import { LazyTrailViewer } from './LazyTrailViewer';
import { MESSAGES } from './messages';
import { TrailErrorBoundary } from './TrailErrorBoundary';
import { TrailViewerSkeleton } from './TrailViewerSkeleton';
import { useThemeMode } from './useThemeMode';

const EMBED_HEIGHT = '100vh';

/** iframe 用の画面（`/embed`）。ヘッダーを持たず、枠の高さいっぱいに表示する。 */
export function TrailEmbed() {
  const searchParams = useSearchParams();
  const locale = parseLocale(searchParams.get('lang')) ?? 'ja';
  const { mode, ready } = useThemeMode(parseThemeMode(searchParams.get('theme')));
  const messages = MESSAGES[locale];

  return (
    <main>
      {ready ? (
        <TrailErrorBoundary height={EMBED_HEIGHT} messages={messages}>
          <div style={{ height: EMBED_HEIGHT }}>
            <LazyTrailViewer
              locale={locale}
              isDark={mode === 'dark'}
              containerHeight={EMBED_HEIGHT}
              initialTab={parseNonNegativeInt(searchParams.get('tab'))}
              initialC4Level={parseNonNegativeInt(searchParams.get('c4level'))}
            />
          </div>
        </TrailErrorBoundary>
      ) : (
        <TrailViewerSkeleton height={EMBED_HEIGHT} label={messages.loading} />
      )}
    </main>
  );
}
