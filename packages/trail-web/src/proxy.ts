import { type NextRequest, NextResponse } from 'next/server';

import { buildCsp, EMBED_PATH, parseAllowedOrigins } from './lib/csp';
import { parseLocale } from './lib/viewerParams';

/** 画面の応答へ CSP を付け、nonce と言語をレイアウトへ渡す。 */
export function proxy(request: NextRequest) {
  const { pathname, searchParams } = request.nextUrl;
  const nonce = Buffer.from(crypto.randomUUID()).toString('base64');
  const csp = buildCsp({
    pathname,
    nonce,
    isDev: process.env.NODE_ENV === 'development',
    supabaseUrl: process.env.NEXT_PUBLIC_SUPABASE_URL,
    allowedOrigins: parseAllowedOrigins(process.env.TRAIL_EMBED_ALLOWED_ORIGINS),
  });

  const requestHeaders = new Headers(request.headers);
  requestHeaders.set('x-nonce', nonce);
  requestHeaders.set('Content-Security-Policy', csp);
  requestHeaders.set('x-trail-locale', resolveLocale(pathname, searchParams));

  const response = NextResponse.next({ request: { headers: requestHeaders } });
  response.headers.set('Content-Security-Policy', csp);
  return response;
}

function resolveLocale(pathname: string, searchParams: URLSearchParams): string {
  if (pathname === '/en') return 'en';
  if (pathname === EMBED_PATH) return parseLocale(searchParams.get('lang')) ?? 'ja';
  return 'ja';
}

export const config = {
  matcher: [
    {
      // API と Next の静的ファイルだけを対象外にする。API のヘッダーは next.config.ts が与える。
      // 拡張子や prefetch のヘッダーでは外さない。外すと、拡張子付きパスの 404 や prefetch の
      // 応答が CSP を持たずに返り、iframe に入れられる。
      // Next はこの値をビルド時に静的に読む。定数を参照せず、文字列をここに直接書く。
      source: '/((?!api/|api$|_next/static|_next/image).*)',
    },
  ],
};
