/** 画面のクエリ（tab・c4level・lang・theme）の読み取り。 */

export type Locale = 'ja' | 'en';
export type ThemeMode = 'light' | 'dark';

export function parseNonNegativeInt(value: string | null | undefined): number | undefined {
  if (!value || !/^\d+$/.test(value)) return undefined;
  return Number(value);
}

export function parseLocale(value: string | null | undefined): Locale | undefined {
  return value === 'ja' || value === 'en' ? value : undefined;
}

export function parseThemeMode(value: string | null | undefined): ThemeMode | undefined {
  return value === 'light' || value === 'dark' ? value : undefined;
}
