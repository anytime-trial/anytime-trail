export function TrailViewerSkeleton({
  height,
  label = 'Loading trail viewer',
}: Readonly<{ height: string; label?: string }>) {
  return (
    <div className="trail-skeleton" style={{ height }} role="status" aria-live="polite">
      <span className="trail-visually-hidden">{label}</span>
      <div className="trail-skeleton__bar" />
      <div className="trail-skeleton__body" />
    </div>
  );
}
