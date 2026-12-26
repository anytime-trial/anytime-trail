'use client';

import dynamic from 'next/dynamic';

import { TrailViewerSkeleton } from './TrailViewerSkeleton';

/** ビューアはブラウザの API を使うので、クライアントでだけ読み込む。 */
export const LazyTrailViewer = dynamic(
  () => import('./TrailViewer').then((m) => ({ default: m.TrailViewer })),
  // 親が高さを持つ（TrailScreen / TrailEmbed）。読み込みの間も枠を空にしない
  { ssr: false, loading: () => <TrailViewerSkeleton height="100%" /> },
);
