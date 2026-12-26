'use client';

import dynamic from 'next/dynamic';

/** ビューアはブラウザの API を使うので、クライアントでだけ読み込む。 */
export const LazyTrailViewer = dynamic(
  () => import('./TrailViewer').then((m) => ({ default: m.TrailViewer })),
  { ssr: false },
);
