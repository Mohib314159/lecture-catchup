/** Settings, Revisit: bring attempted and skipped questions back after a few days. */
import { setRevisitSettings, useRevisitSettings } from '../../../state/revisit';
import { Row, Section } from '../parts';

export default function RevisitSection() {
  const { enabled, afterDays } = useRevisitSettings();
  return (
    <Section title="Revisit" hint="Questions you got stuck on or skipped come back later. On this device only.">
      <Row label="Revisit hard questions">
        <input
          type="checkbox"
          role="switch"
          aria-label="Revisit hard questions"
          checked={enabled}
          onChange={(e) => setRevisitSettings({ enabled: e.target.checked })}
          className="h-5 w-5 accent-accent"
        />
      </Row>
      {enabled && (
        <Row label="Revisit hard questions after" help="Counted from your last attempt.">
          <input
            type="number"
            aria-label="Revisit after days"
            className="input num w-20"
            min={1}
            max={60}
            value={afterDays}
            onChange={(e) => e.target.value && setRevisitSettings({ afterDays: Number(e.target.value) })}
          />
          <span className="text-sm text-ink-3">days</span>
        </Row>
      )}
    </Section>
  );
}
