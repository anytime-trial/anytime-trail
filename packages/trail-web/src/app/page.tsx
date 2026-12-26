import { Suspense } from 'react';

import { MESSAGES } from './components/messages';
import { TrailScreen } from './components/TrailScreen';
import { TrailViewerSkeleton } from './components/TrailViewerSkeleton';

export default function HomePage() {
  return (
    <Suspense fallback={<TrailViewerSkeleton height="100vh" label={MESSAGES.ja.loading} />}>
      <TrailScreen locale="ja" />
    </Suspense>
  );
}
