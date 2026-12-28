/** Settings, Answers on this device: whether this browser has its own language model, and how to switch it on. */
import { STORE_EDITION } from '@core';
import { browser } from '../../../lib/browser';
import { useAnswerModel } from '../../../state/answer';
import { Row, Section } from '../parts';

export default function AnswerSection() {
  const model = useAnswerModel();
  const ready = model === 'available';
  const can = ready || model === 'downloadable' || model === 'downloading';
  // Switching it on means changing the browser's hidden settings, which a copy from a store should not ask of anyone.
  if (STORE_EDITION && !can) return null;
  return (
    <Section title="Answers on this device (experimental)" hint={`Ask a whole question in Search and your browser can answer it from your own pages${STORE_EDITION ? '' : ' and transcripts'}, with the line it came from and a link. Free, no account, nothing sent.`}>
      <Row
        label={ready ? 'Ready' : can ? 'Available, not downloaded yet' : 'Not switched on in this browser'}
        help={
          ready
            ? 'Search works the same without it.'
            : can
              ? 'Ask a question in Search and choose Download and answer. Your browser fetches its own model once. It is large and needs about 20 GB of free space.'
              : browser().name === 'Edge'
                ? 'Open edge://flags in a new tab, search for Prompt API, choose Enabled and restart Edge. It needs Edge 158 or later, about 20 GB of free space and a recent graphics card. Search works the same without it.'
                : 'Your browser or computer doesn’t offer one. Search works the same without it.'
        }
      >
        <span className={`h-2 w-2 rounded-full ${ready ? 'bg-good' : 'bg-ink-4'}`} aria-hidden />
      </Row>
    </Section>
  );
}
