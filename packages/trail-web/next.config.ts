import type { NextConfig } from 'next';

const COMMON_HEADERS = [
  { key: 'X-Content-Type-Options', value: 'nosniff' },
  { key: 'Referrer-Policy', value: 'strict-origin-when-cross-origin' },
  { key: 'Permissions-Policy', value: 'camera=(), microphone=(), geolocation=()' },
  { key: 'Strict-Transport-Security', value: 'max-age=31536000; includeSubDomains' },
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
      // 画面の frame-ancestors は src/proxy.ts が CSP で与える（/embed だけを許す）。
      // proxy を通らない API は、ここで iframe への埋め込みを禁じる。
      { source: '/api/:path*', headers: [{ key: 'X-Frame-Options', value: 'DENY' }] },
    ];
  },
};

export default nextConfig;
