import { aliasesJsonToText } from '../../src/rag/ftsSync';

describe('aliasesJsonToText (pure function)', () => {
  test('JSON 配列を半角スペース区切り文字列に変換', () => {
    expect(aliasesJsonToText('["foo","bar","baz"]')).toBe('foo bar baz');
  });

  test('空配列は空文字', () => {
    expect(aliasesJsonToText('[]')).toBe('');
  });

  test('空文字 / null / undefined は空文字', () => {
    expect(aliasesJsonToText('')).toBe('');
    expect(aliasesJsonToText(null as unknown as string)).toBe('');
    expect(aliasesJsonToText(undefined as unknown as string)).toBe('');
  });

  test('壊れた JSON は空文字 (throw しない)', () => {
    expect(aliasesJsonToText('not-json')).toBe('');
  });

  test('文字列以外の要素は除外する', () => {
    expect(aliasesJsonToText('["foo", 1, null, "bar"]')).toBe('foo bar');
  });

  test('オブジェクトや配列以外の JSON は空文字', () => {
    expect(aliasesJsonToText('{"a": 1}')).toBe('');
    expect(aliasesJsonToText('"plain string"')).toBe('');
  });
});
