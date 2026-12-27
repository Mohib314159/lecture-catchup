/** "View transcript" and "Copy full transcript", the same in every lecture's menu. */
import type { Lecture } from '@core';
import type { MenuItem } from '../../components/ui/Menu';
import { navigate } from '../../router';
import { canHaveTranscript, copyFullTranscript } from '../../state/transcripts';

export function transcriptItems(l: Pick<Lecture, 'id' | 'url'>): MenuItem[] {
  if (!canHaveTranscript(l)) return [];
  return [
    { label: 'View transcript', onSelect: () => navigate('transcript', l.id) },
    { label: 'Copy full transcript', onSelect: () => void copyFullTranscript(l.id) },
  ];
}
