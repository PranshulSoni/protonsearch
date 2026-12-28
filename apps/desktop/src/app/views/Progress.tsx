/** Something being installed: what it is doing now, over one bar. */
export function Progress({ label, percent }: { label: string; percent: number }) {
  return (
    <div className="progress">
      <span role="status">{label}…</span>
      <div className="progress-bar" role="progressbar" aria-label={label} aria-valuenow={Math.round(percent)}>
        <span style={{ width: `${Math.max(4, percent)}%` }} />
      </div>
    </div>
  );
}
