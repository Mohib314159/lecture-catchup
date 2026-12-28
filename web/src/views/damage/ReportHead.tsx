/** The head of a report page (damage report, how cooked you are), in each look. The band's is Today's own band. */
import { Top } from '../today/looks/Band';
import type { Hero } from '../today/looks/hero';
import './damage.css';

export function ReportHead({ look, hero, date, label }: { look: string; hero: Hero; date: string; label: string }) {
  if (look === 'band')
    return (
      <div className="tb">
        <Top hero={hero} label={label} />
      </div>
    );
  return (
    <header className="dm-head">
      {look === 'pad' && (
        <div className="dm-binding" aria-hidden>
          {Array.from({ length: 24 }, (_, i) => (
            <i key={i} />
          ))}
        </div>
      )}
      <div className="dm-sheet">
        <p className="dm-place">
          <span>{hero.place}</span>
          <span>{date}</span>
        </p>
        <h2 className="dm-title">{hero.title}</h2>
        {hero.detail && <p className="dm-detail">{hero.detail}</p>}
        <div className="dm-acts">
          {hero.primary && (
            <button type="button" className="dm-go" onClick={hero.primary.run} title={hero.primary.title}>
              {hero.primary.label}
            </button>
          )}
          {hero.links.map((l) => (
            <button key={l.label} type="button" className="dm-link" onClick={l.run}>
              {l.label}
            </button>
          ))}
        </div>
      </div>
    </header>
  );
}
