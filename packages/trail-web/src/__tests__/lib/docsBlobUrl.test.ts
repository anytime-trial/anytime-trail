import { buildDocsBlobUrl } from '../../lib/docsBlobUrl';

describe('buildDocsBlobUrl', () => {
  it('owner/repo とパスから main の blob URL を作る', () => {
    expect(buildDocsBlobUrl('owner/repo', 'spec/31.trail/a.ja.md')).toEqual({
      ok: true,
      url: 'https://github.com/owner/repo/blob/main/spec/31.trail/a.ja.md',
    });
  });

  it('リポジトリは GitHub の URL 形式でも受ける', () => {
    expect(buildDocsBlobUrl('https://github.com/owner/repo.git', 'a.md')).toEqual({
      ok: true,
      url: 'https://github.com/owner/repo/blob/main/a.md',
    });
  });

  it('パスの各部分をエンコードし、区切りは保つ', () => {
    expect(buildDocsBlobUrl('owner/repo', '設計 書/a#b?.md')).toEqual({
      ok: true,
      url: 'https://github.com/owner/repo/blob/main/%E8%A8%AD%E8%A8%88%20%E6%9B%B8/a%23b%3F.md',
    });
  });

  it('先頭のスラッシュは落とす', () => {
    expect(buildDocsBlobUrl('owner/repo', '/a.md')).toEqual({
      ok: true,
      url: 'https://github.com/owner/repo/blob/main/a.md',
    });
  });

  it('リポジトリが未設定なら config のエラーを返す', () => {
    expect(buildDocsBlobUrl(undefined, 'a.md')).toEqual({ ok: false, reason: 'repo-missing' });
    expect(buildDocsBlobUrl('', 'a.md')).toEqual({ ok: false, reason: 'repo-missing' });
  });

  it('リポジトリの形式が不正ならエラーを返す', () => {
    for (const repo of ['owner', 'owner/repo/extra', 'ow ner/repo', 'https://evil.example.com/owner/repo', '../x/y']) {
      expect(buildDocsBlobUrl(repo, 'a.md')).toEqual({ ok: false, reason: 'repo-invalid' });
    }
  });

  it('.md で終わらないパス、空のパス、.. を含むパスは拒む', () => {
    for (const p of [null, '', 'a.txt', '../a.md', 'x/../a.md', 'x\\..\\a.md', 'a.md/']) {
      expect(buildDocsBlobUrl('owner/repo', p)).toEqual({ ok: false, reason: 'path-invalid' });
    }
  });

  it('スキームやホストを差し込むパスは、GitHub のパスの一部としてエンコードされる', () => {
    const r = buildDocsBlobUrl('owner/repo', '//evil.example.com/a.md');
    expect(r).toEqual({
      ok: true,
      url: 'https://github.com/owner/repo/blob/main/evil.example.com/a.md',
    });
  });
});
