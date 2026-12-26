import { modKey } from '../../lib/keys';
import { ui, useOpenPanel } from '../../lib/ui';
import { Modal } from '../ui';
import { useLook } from './appearance';
import { NAV } from './nav';

function Keys({ keys }: { keys: string[] }) {
  return (
    <span className="flex items-center gap-1">
      {keys.map((k, i) =>
        k === 'then' ? (
          <span key={i} className="text-2xs text-ink-4">then</span>
        ) : (
          <span key={i} className="kbd">{k}</span>
        ),
      )}
    </span>
  );
}

export function ShortcutsModal() {
  const open = useOpenPanel() === 'shortcuts';
  const look = useLook();
  const groups: { title: string; rows: [string, string[]][] }[] = [
    {
      title: 'General',
      rows: [
        ['Command palette', [modKey, 'K']],
        ['ChatGPT panel', [modKey, '.']],
        ['Keyboard shortcuts', ['?']],
        ...(look === 'classic' ? [['Collapse or expand the sidebar', ['[']] as [string, string[]]] : []),
        ['Quick note', ['Shift', 'N']],
        ['Flag something confusing', ['Shift', 'C']],
        ['Close dialog', ['Esc']],
      ],
    },
    {
      title: 'Go to',
      rows: NAV.map((n) => [n.label, [n.key]] as [string, string[]]),
    },
    {
      title: 'Go to with G',
      rows: NAV.map((n) => [n.label, ['G', 'then', n.g]] as [string, string[]]),
    },
    {
      title: 'Today',
      rows: [
        ['Move through the list', ['J', 'K']],
        ['Open the selected task', ['↵']],
        ['Start or stop its timer', ['T']],
        ['Mark it done', ['X']],
      ],
    },
    {
      title: 'Problem sheet',
      rows: [
        ['Solved', ['S']],
        ['Attempted', ['A']],
        ['Skip', ['K']],
        ['Pause or resume', ['Space']],
        ['Rate difficulty, just after a question', ['1', '–', '5']],
        ['Undo the last press', ['U']],
        ['Search in the PDF, once you click it', [modKey, 'F']],
        ['Zoom in or out', [modKey, '+', '−']],
        ['Zoom back to the usual size', [modKey, '0']],
        ['Leave full screen', ['Esc']],
        ['Back', ['Alt', '←']],
      ],
    },
    {
      title: 'Plan',
      rows: [
        ['Scroll the board a day', ['←', '→']],
        ['What if', ['W']],
      ],
    },
    {
      title: 'In the palette',
      rows: [
        ['Move', ['↑', '↓']],
        ['Run', ['↵']],
        ['Back / close', ['Esc']],
      ],
    },
  ];
  return (
    <Modal open={open} onClose={ui.close} title="Keyboard shortcuts" width={560}>
      <div className="grid gap-x-8 gap-y-5 sm:grid-cols-2">
        {groups.map((g) => (
          <div key={g.title}>
            <div className="label mb-2">{g.title}</div>
            <div className="flex flex-col">
              {g.rows.map(([label, keys]) => (
                <div key={label} className="flex h-8 items-center justify-between gap-3 text-sm text-ink-2">
                  <span>{label}</span>
                  <Keys keys={keys} />
                </div>
              ))}
            </div>
          </div>
        ))}
      </div>
    </Modal>
  );
}
