'use client';

import type { Locale, ThemeMode } from '../../lib/viewerParams';
import type { Messages } from './messages';

export function SiteHeader({
  locale,
  mode,
  search,
  messages,
  onToggleTheme,
}: Readonly<{
  locale: Locale;
  mode: ThemeMode;
  /** 今のクエリ（`?` を含む。無ければ空文字）。言語を切り替えても保つ */
  search: string;
  messages: Messages;
  onToggleTheme: () => void;
}>) {
  const otherLocale: Locale = locale === 'ja' ? 'en' : 'ja';
  const otherHref = `${otherLocale === 'en' ? '/en' : '/'}${search}`;
  return (
    <header className="trail-header">
      <h1 className="trail-header__title">{messages.siteName}</h1>
      <div className="trail-header__actions">
        <a
          className="trail-header__button"
          href={otherHref}
          hrefLang={otherLocale}
          lang={otherLocale}
          aria-label={messages.switchLocaleLabel}
        >
          {messages.switchLocaleText}
        </a>
        <button
          type="button"
          className="trail-header__button"
          onClick={onToggleTheme}
          aria-label={mode === 'dark' ? messages.toLight : messages.toDark}
          aria-pressed={mode === 'dark'}
        >
          <span aria-hidden="true">{mode === 'dark' ? '☀' : '☾'}</span>
        </button>
      </div>
    </header>
  );
}
