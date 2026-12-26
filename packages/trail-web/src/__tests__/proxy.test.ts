/**
 * @jest-environment node
 */
import { NextRequest } from 'next/server';

import nextConfig, { API_HEADERS } from '../../next.config';
import { config, proxy } from '../proxy';

function run(path: string, headers?: Record<string, string>) {
  return proxy(new NextRequest(`https://trail.example.com${path}`, { headers }));
}

function frameAncestors(csp: string | null): string | undefined {
  return csp?.split('; ').find((d) => d.startsWith('frame-ancestors'));
}

describe('proxy', () => {
  const original = process.env.TRAIL_EMBED_ALLOWED_ORIGINS;

  beforeEach(() => {
    process.env.TRAIL_EMBED_ALLOWED_ORIGINS = 'https://www.example.com';
  });

  afterEach(() => {
    if (original === undefined) delete process.env.TRAIL_EMBED_ALLOWED_ORIGINS;
    else process.env.TRAIL_EMBED_ALLOWED_ORIGINS = original;
  });

  it('/embed の応答だけが、許可したオリジンの iframe に入れられる', () => {
    const csp = run('/embed?tab=1').headers.get('Content-Security-Policy');
    expect(frameAncestors(csp)).toBe("frame-ancestors 'self' https://www.example.com");
  });

  it('/embed 以外は、存在しないパスも含めて iframe に入れられない', () => {
    for (const path of ['/', '/en', '/embed/x', '/embedded', '/Embed', '/nope.png', '/embed.json']) {
      const csp = run(path).headers.get('Content-Security-Policy');
      expect(frameAncestors(csp)).toBe("frame-ancestors 'none'");
    }
  });

  it('prefetch のヘッダーが付いた要求にも CSP を付ける', () => {
    const csp = run('/', { purpose: 'prefetch', 'next-router-prefetch': '1' }).headers.get(
      'Content-Security-Policy',
    );
    expect(frameAncestors(csp)).toBe("frame-ancestors 'none'");
  });

  it('応答ごとに違う nonce を script-src に入れる', () => {
    const pick = (csp: string | null) => /'nonce-([^']+)'/.exec(csp ?? '')?.[1];
    const a = pick(run('/').headers.get('Content-Security-Policy'));
    const b = pick(run('/').headers.get('Content-Security-Policy'));
    expect(a).toBeTruthy();
    expect(a).not.toBe(b);
  });

  it('言語を、パスと /embed の lang から決めてレイアウトへ渡す', () => {
    const locale = (path: string) => run(path).headers.get('x-middleware-request-x-trail-locale');
    expect(locale('/')).toBe('ja');
    expect(locale('/en')).toBe('en');
    expect(locale('/embed')).toBe('ja');
    expect(locale('/embed?lang=en')).toBe('en');
    expect(locale('/embed?lang=fr')).toBe('ja');
  });
});

describe('proxy の matcher', () => {
  const re = new RegExp(`^${config.matcher[0].source}$`);

  it('config は prefetch のヘッダーで経路を外さない', () => {
    expect(config.matcher).toHaveLength(1);
    expect(Object.keys(config.matcher[0])).toEqual(['source']);
  });

  it('画面と、拡張子付きのパスを対象にする', () => {
    for (const path of ['/', '/en', '/embed', '/nope.png', '/embed.json', '/apix', '/favicon.ico']) {
      expect(re.test(path)).toBe(true);
    }
  });

  it('API と Next の静的ファイルは対象外にする', () => {
    for (const path of ['/api', '/api/trail/sessions', '/_next/static/a.js', '/_next/image']) {
      expect(re.test(path)).toBe(false);
    }
  });
});

describe('next.config の応答ヘッダー', () => {
  it('API は何も読み込ませず、iframe にも入れさせない', async () => {
    const rules = await nextConfig.headers?.();
    const api = rules?.find((r) => r.source === '/api/:path*');
    expect(api?.headers).toEqual(API_HEADERS);
    expect(API_HEADERS).toContainEqual({ key: 'X-Frame-Options', value: 'DENY' });
    expect(API_HEADERS).toContainEqual({
      key: 'Content-Security-Policy',
      value: "default-src 'none'; frame-ancestors 'none'",
    });
  });

  it('すべての経路に nosniff と HSTS を付ける', async () => {
    const rules = await nextConfig.headers?.();
    const all = rules?.find((r) => r.source === '/(.*)');
    const keys = all?.headers.map((h) => h.key);
    expect(keys).toEqual(
      expect.arrayContaining([
        'X-Content-Type-Options',
        'Referrer-Policy',
        'Permissions-Policy',
        'Strict-Transport-Security',
      ]),
    );
  });
});
