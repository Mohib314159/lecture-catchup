/** A small drawing of the mini window the extension puts on a lecture (extension/src/echo/overlay). */
export function MiniWindow() {
  return (
    <div className="tour-mini" aria-hidden>
      <p>
        Theorem 4.2
        <br />
        Every compact subset
        <br />
        of ℝ is closed
        <br />
        and bounded.
      </p>
      <div>
        <section>
          Analysis
          <strong>Compactness I</strong>
          <b>12</b> min left
        </section>
        <ul>
          <li>Note</li>
          <li>Bookmark</li>
          <li>Confused</li>
        </ul>
        <em>Mark complete</em>
      </div>
    </div>
  );
}
