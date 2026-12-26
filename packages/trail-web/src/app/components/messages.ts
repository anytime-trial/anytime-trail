import type { Locale } from '../../lib/viewerParams';

export interface Messages {
  readonly siteName: string;
  readonly switchLocaleText: string;
  readonly toDark: string;
  readonly toLight: string;
  readonly loading: string;
  readonly errorTitle: string;
  readonly errorUnknown: string;
  readonly retry: string;
}

export const MESSAGES: Record<Locale, Messages> = {
  ja: {
    siteName: 'Anytime Trail',
    switchLocaleText: 'English',
    toDark: 'ダークモードに切り替える',
    toLight: 'ライトモードに切り替える',
    loading: 'ビューアを読み込み中',
    errorTitle: '表示中にエラーが発生しました',
    errorUnknown: '原因を特定できませんでした',
    retry: '再試行',
  },
  en: {
    siteName: 'Anytime Trail',
    switchLocaleText: '日本語',
    toDark: 'Switch to dark mode',
    toLight: 'Switch to light mode',
    loading: 'Loading the viewer',
    errorTitle: 'Something went wrong while rendering',
    errorUnknown: 'The cause could not be identified',
    retry: 'Retry',
  },
};
