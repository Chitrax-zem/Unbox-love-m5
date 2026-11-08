export default function Loading() {
  return (
    <div role="status" aria-live="polite" aria-busy="true">
      <div className="adm-skeleton adm-skeleton--title" />
      <div className="adm-stats">
        {[0, 1, 2, 3, 4, 5].map((i) => <div key={i} className="adm-skeleton adm-skeleton--card" />)}
      </div>
      <span className="adm-visually-hidden">Loading…</span>
    </div>
  );
}
