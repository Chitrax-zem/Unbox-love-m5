'use client';

/** Error boundary for the panel pages: fixed text only (the underlying error is never shown). */
export default function PanelError({ reset }: { error: Error & { digest?: string }; reset: () => void }) {
  return (
    <div className="adm-alert adm-alert--error" role="alert">
      <strong>Something went wrong.</strong> The page could not be displayed. Nothing was changed.{' '}
      <button type="button" className="adm-btn adm-btn--ghost adm-btn--sm" onClick={() => reset()}>Try again</button>
    </div>
  );
}
