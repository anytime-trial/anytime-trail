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
      // API と静的ファイルは対象外にする。API の埋め込み禁止は next.config.ts が与える。
      source:
        '/((?!api|_next/static|_next/image|.*\\.(?:ico|png|jpe?g|gif|svg|webp|avif|json|txt|xml|js|mjs|css|map|wasm|woff2?|ttf)$).*)',
      missing: [
        { type: 'header', key: 'next-router-prefetch' },
        { type: 'header', key: 'purpose', value: 'prefetch' },
      ],
    },
  ],
};
