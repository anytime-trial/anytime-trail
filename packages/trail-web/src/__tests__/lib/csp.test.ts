import { buildCsp, parseAllowedOrigins } from '../../lib/csp';

describe('parseAllowedOrigins', () => {
  it('空白区切りのオリジンを正規化して返す', () => {
    expect(parseAllowedOrigins('https://a.example.com  https://b.example.com/path')).toEqual([
      'https://a.example.com',
      'https://b.example.com',
    ]);
  });

  it('未設定と空文字は空配列になる', () => {
    expect(parseAllowedOrigins(undefined)).toEqual([]);
    expect(parseAllowedOrigins('  ')).toEqual([]);
  });

  it('URL として読めない値と http(s) 以外は捨てる', () => {
    expect(parseAllowedOrigins("not-a-url javascript:alert(1) 'self' *")).toEqual([]);
  });

  it('ワイルドカードと CSP の区切り文字を含むホスト名は捨てる', () => {
    expect(
      parseAllowedOrigins(
        "https://* https://*.example.com https://a.example.com; https://a.example.com,https://b.example.com https://a'b.example.com",
      ),
    ).toEqual([]);
  });

  it('ポート付きのオリジンは残す', () => {
    expect(parseAllowedOrigins('http://localhost:3000')).toEqual(['http://localhost:3000']);
  });

  it('重複を除く', () => {
    expect(parseAllowedOrigins('https://a.example.com https://a.example.com/')).toEqual([
      'https://a.example.com',
    ]);
  });
});

describe('buildCsp', () => {
  const base = { nonce: 'abc', isDev: false, supabaseUrl: undefined, allowedOrigins: [] };

  it('/embed 以外は frame-ancestors を none にする', () => {
    expect(buildCsp({ ...base, pathname: '/' })).toContain("frame-ancestors 'none'");
    expect(buildCsp({ ...base, pathname: '/en' })).toContain("frame-ancestors 'none'");
    expect(buildCsp({ ...base, pathname: '/embedded' })).toContain("frame-ancestors 'none'");
  });

  it('/embed は self と許可したオリジンだけを frame-ancestors に入れる', () => {
    const csp = buildCsp({
      ...base,
      pathname: '/embed',
      allowedOrigins: ['https://www.example.com'],
    });
    expect(csp).toContain("frame-ancestors 'self' https://www.example.com");
  });

  it('許可が無ければ /embed は self だけになる', () => {
    const csp = buildCsp({ ...base, pathname: '/embed' });
    expect(csp).toMatch(/frame-ancestors 'self'(;|$)/);
  });

  it('script-src は nonce を持ち、本番では unsafe-eval を持たない', () => {
    const csp = buildCsp({ ...base, pathname: '/' });
    expect(csp).toContain("script-src 'self' 'nonce-abc'");
    expect(csp).not.toContain('unsafe-eval');
  });

  it('開発時だけ unsafe-eval を足す', () => {
    expect(buildCsp({ ...base, pathname: '/', isDev: true })).toContain("'unsafe-eval'");
  });

  it('Supabase の URL はオリジンだけを connect-src に足す', () => {
    const csp = buildCsp({ ...base, pathname: '/', supabaseUrl: 'https://x.supabase.co/rest/v1' });
    expect(csp).toContain("connect-src 'self' https://x.supabase.co;");
  });

  it('ワイルドカードの Supabase の URL は足さない', () => {
    const csp = buildCsp({ ...base, pathname: '/', supabaseUrl: 'https://*' });
    expect(csp).toContain("connect-src 'self';");
  });

  it('読めない Supabase の URL は足さない', () => {
    const csp = buildCsp({ ...base, pathname: '/', supabaseUrl: 'x; script-src *' });
    expect(csp).toContain("connect-src 'self';");
    expect(csp).not.toContain('script-src *');
  });
});
