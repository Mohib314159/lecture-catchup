/** What is drawn on a sheet: the question being worked on in highlighter, finished ones in red pen in the margin. */
import '@fontsource/mynerve/latin-400.css';

export interface PdfMark {
  page: number;
  kind: 'now' | 'stem' | 'solved' | 'attempted' | 'skipped';
  /** PDF units from the top left corner of the whole page. */
  top: number;
  bottom: number;
  left: number;
  right: number;
  /** Written beside the tick. */
  note?: string;
}

const PEN = {
  solved: 'M3 17c3 3 5 7 7 11C15 17 22 8 33 3',
  attempted: 'M3 17c5-8 10-8 15-2s10 6 15-2',
  skipped: 'M6 16h24',
};

/** `x` and `y`: what was cut off the page's left and top. `width`: what is left of it. */
export function PdfMarks({ marks, scale, x, y, width }: { marks: PdfMark[]; scale: number; x: number; y: number; width: number }) {
  return (
    <div className="lc-pdf-marks" aria-hidden>
      {marks.map((m) => {
        const top = (m.top - y) * scale;
        const left = Math.max(0, m.left - x) * scale;
        const right = Math.min(width, m.right - x) * scale;
        const key = `${m.kind}:${m.top}`;
        if (m.kind === 'now' || m.kind === 'stem') {
          return <span key={key} className="lc-hi" data-kind={m.kind} style={{ top: top - 4, left: left - 12, width: right - left + 24, height: (m.bottom - m.top) * scale + 8 }} />;
        }
        return (
          <span key={key} className="lc-pen" data-kind={m.kind} style={{ top: top + 3, left: left - 6 }}>
            {m.note && <b>{m.note}</b>}
            <svg viewBox="0 0 36 31">
              <path d={PEN[m.kind]} />
            </svg>
          </span>
        );
      })}
    </div>
  );
}
