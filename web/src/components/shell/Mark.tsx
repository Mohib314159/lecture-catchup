/** Monochrome app mark: a ring with a three-quarter arc. Follows the palette's ink. */
export function Mark({ size = 18 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 18 18" aria-hidden className="shrink-0">
      <circle cx="9" cy="9" r="7" fill="none" style={{ stroke: 'rgb(var(--c-line-strong))' }} strokeWidth="2.25" />
      <path d="M9 2a7 7 0 1 1-7 7" fill="none" style={{ stroke: 'rgb(var(--c-ink))' }} strokeWidth="2.25" strokeLinecap="round" />
    </svg>
  );
}
