/** Settings: open the first-run steps, or the tour, again. */
import { navigate } from '../../../router';
import { startTour } from '../../../components/tour/tourState';
import { Row, Section } from '../parts';

export default function WelcomeSection() {
  return (
    <Section title="Setup">
      <Row label="Welcome guide" help="Pick a look, check your modules and set your hours, one step at a time.">
        <button type="button" className="btn" onClick={() => navigate('welcome')}>
          Open
        </button>
      </Row>
      <Row label="Quick tour" help="Points at the main parts of Today. Takes half a minute.">
        <button type="button" className="btn" onClick={startTour}>
          Show me round
        </button>
      </Row>
    </Section>
  );
}
