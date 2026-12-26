import type { NextConfig } from 'next';

const COMMON_HEADERS = [
  { key: 'X-Content-Type-Options', value: 'nosniff' },
  { key: 'Referrer-Policy', value: 'strict-origin-when-cross-origin' },
  { key: 'Permissions-Policy', value: 'camera=(), microphone=(), geolocation=()' },
  { key: 'Strict-Transport-Security', value: 'max-age=31536000; includeSubDomains' },
];

export const API_HEADERS = [
  { key: 'X-Frame-Options', value: 'DENY' },
  { key: 'Content-Security-Policy', value: "default-src 'none'; frame-ancestors 'none'" },
];

const nextConfig: NextConfig = {
  devIndicators: false,
  // workspace パッケージは TypeScript のソースを直接公開している
  transpilePackages: [
    '@anytime-markdown/chart-core',
    '@anytime-markdown/cooccurrence-viewer',
    '@anytime-markdown/graph-core',
    '@anytime-markdown/spreadsheet-core',
    '@anytime-markdown/spreadsheet-viewer',
    '@anytime-markdown/trail-activity',
    '@anytime-markdown/trail-viewer',
    '@anytime-markdown/ui-core',
  ],
  async headers() {
    return [
      { source: '/(.*)', headers: COMMON_HEADERS },
      // 画面の CSP は src/proxy.ts が与える（iframe に入れられるのは /embed だけ）。
      // proxy を通らない API は JSON と転送しか返さないので、何も読み込ませず、埋め込みも禁じる。
      { source: '/api/:path*', headers: API_HEADERS },
    ];
  },
};

export default nextConfig;
