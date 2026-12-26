import './globals.css';

import type { Metadata } from 'next';
import { headers } from 'next/headers';

import { parseLocale } from '../lib/viewerParams';

export const metadata: Metadata = {
  title: 'Anytime Trail',
  description: 'Anytime Trail viewer for development sessions, commits, and code graphs.',
  // 開発者自身の記録を閲覧するビューアで検索流入の価値がないため、インデックス対象から外す
  robots: { index: false, follow: false },
  icons: { icon: '/icon.svg' },
};

export default async function RootLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  // headers() を読むと動的レンダリングになり、proxy が渡した nonce が Next のスクリプトへ付く
  const requestHeaders = await headers();
  const locale = parseLocale(requestHeaders.get('x-trail-locale')) ?? 'ja';
  return (
    <html lang={locale}>
      <body>{children}</body>
    </html>
  );
}
