import { Suspense } from 'react';

import { TrailEmbed } from '../components/TrailEmbed';
import { TrailViewerSkeleton } from '../components/TrailViewerSkeleton';

export default function EmbedPage() {
  return (
    <Suspense fallback={<TrailViewerSkeleton height="100vh" />}>
      <TrailEmbed />
    </Suspense>
  );
}
