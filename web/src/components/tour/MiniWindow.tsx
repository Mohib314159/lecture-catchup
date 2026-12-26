/** A small drawing of what the extension puts on a lecture (extension/src/echo/overlay): the dot, and the line it opens. */
export function MiniWindow() {
  return (
    <div className="tour-mini" aria-hidden>
      <div>
        <p>
          Why we forget
          <br />
          Most of it goes in the first day,
          <br />
          unless you go over it again.
        </p>
        <ul>
          <li>12 min left</li>
          <li>Confused</li>
          <li>Note</li>
          <li>Bookmark</li>
        </ul>
      </div>
      <svg viewBox="0 0 88 88">
        <circle cx="44" cy="44" r="41.5" fill="#000" stroke="#4b3d63" strokeWidth="4" />
        <circle cx="44" cy="44" r="41.5" fill="none" stroke="#fff" strokeWidth="4" strokeLinecap="round" strokeDasharray="136 261" transform="rotate(-90 44 44)" />
        <circle cx="44" cy="44" r="36.5" fill="#bb91ff" />
        <ellipse cx="29" cy="42" rx="14" ry="16" fill="#fff" />
        <ellipse cx="59" cy="42" rx="14" ry="16" fill="#fff" />
        <text x="29" y="51.6">1</text>
        <text x="59" y="51.6">2</text>
        <path d="M39 66q5 4 10 0" fill="none" stroke="#120c1c" strokeWidth="3" strokeLinecap="round" />
      </svg>
    </div>
  );
}
