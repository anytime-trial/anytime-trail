import { Suspense } from 'react';

import { MESSAGES } from '../components/messages';
import { TrailScreen } from '../components/TrailScreen';
import { TrailViewerSkeleton } from '../components/TrailViewerSkeleton';

export default function HomePageEn() {
  return (
    <Suspense fallback={<TrailViewerSkeleton height="100vh" label={MESSAGES.en.loading} />}>
      <TrailScreen locale="en" />
    </Suspense>
  );
}
