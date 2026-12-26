import { Suspense } from 'react';

import { TrailScreen } from './components/TrailScreen';
import { TrailViewerSkeleton } from './components/TrailViewerSkeleton';

export default function HomePage() {
  return (
    <Suspense fallback={<TrailViewerSkeleton height="100vh" />}>
      <TrailScreen locale="ja" />
    </Suspense>
  );
}
