import { parseLocale, parseNonNegativeInt, parseThemeMode } from '../../lib/viewerParams';

describe('parseNonNegativeInt', () => {
  it('0 以上の整数を返す', () => {
    expect(parseNonNegativeInt('0')).toBe(0);
    expect(parseNonNegativeInt('4')).toBe(4);
  });

  it('未指定と数でない値は undefined にする', () => {
    for (const v of [null, undefined, '', 'abc', '-1', '1.5', '1e3', ' 2', 'NaN']) {
      expect(parseNonNegativeInt(v)).toBeUndefined();
    }
  });
});

describe('parseLocale', () => {
  it('ja と en だけを受ける', () => {
    expect(parseLocale('ja')).toBe('ja');
    expect(parseLocale('en')).toBe('en');
  });

  it('それ以外は undefined にする', () => {
    for (const v of [null, undefined, '', 'fr', 'EN']) expect(parseLocale(v)).toBeUndefined();
  });
});

describe('parseThemeMode', () => {
  it('light と dark だけを受ける', () => {
    expect(parseThemeMode('light')).toBe('light');
    expect(parseThemeMode('dark')).toBe('dark');
  });

  it('それ以外は undefined にする', () => {
    for (const v of [null, undefined, '', 'system', 'Dark']) expect(parseThemeMode(v)).toBeUndefined();
  });
});
