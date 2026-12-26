/**
 * @jest-environment node
 */
import { NextRequest } from 'next/server';

import { GET } from '../app/api/docs/open/route';

function request(query: string): NextRequest {
  return new NextRequest(`https://trail.example.com/api/docs/open${query}`);
}

describe('GET /api/docs/open', () => {
  const original = process.env.DOCS_GITHUB_REPO;

  afterEach(() => {
    if (original === undefined) delete process.env.DOCS_GITHUB_REPO;
    else process.env.DOCS_GITHUB_REPO = original;
  });

  it('GitHub の該当ファイルへ 302 で転送する', () => {
    process.env.DOCS_GITHUB_REPO = 'owner/repo';
    const res = GET(request('?path=spec%2Fa.ja.md'));
    expect(res.status).toBe(302);
    expect(res.headers.get('location')).toBe('https://github.com/owner/repo/blob/main/spec/a.ja.md');
  });

  it('.. を含むパスは 400 を返し、転送しない', () => {
    process.env.DOCS_GITHUB_REPO = 'owner/repo';
    const res = GET(request('?path=..%2Fsecret.md'));
    expect(res.status).toBe(400);
    expect(res.headers.get('location')).toBeNull();
  });

  it('path が無ければ 400 を返す', () => {
    process.env.DOCS_GITHUB_REPO = 'owner/repo';
    expect(GET(request('')).status).toBe(400);
  });

  it('リポジトリが未設定なら 500 を返す', () => {
    delete process.env.DOCS_GITHUB_REPO;
    expect(GET(request('?path=a.md')).status).toBe(500);
  });

  it('リポジトリが不正なら 500 を返し、転送しない', () => {
    process.env.DOCS_GITHUB_REPO = 'https://evil.example.com/owner/repo';
    const res = GET(request('?path=a.md'));
    expect(res.status).toBe(500);
    expect(res.headers.get('location')).toBeNull();
  });
});
