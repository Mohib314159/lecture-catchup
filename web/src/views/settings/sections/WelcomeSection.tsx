/** Settings: open the first-run welcome steps again. */
import { navigate } from '../../../router';
import { Row, Section } from '../parts';

export default function WelcomeSection() {
  return (
    <Section title="Setup">
      <Row label="Welcome guide" help="Connect, check your modules and set your hours, one step at a time.">
        <button type="button" className="btn" onClick={() => navigate('welcome')}>
          Open
        </button>
      </Row>
    </Section>
  );
}
