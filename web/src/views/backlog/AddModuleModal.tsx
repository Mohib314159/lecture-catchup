import { useState } from 'react';
import { MODULE_COLORS } from '@core';
import { actions, useAppState } from '../../state/store';
import { Modal, Segmented } from '../../components/ui';
import { Swatches } from './shared';

export default function AddModuleModal({
  open,
  onClose,
  onAdded,
}: {
  open: boolean;
  onClose: () => void;
  onAdded: (id: string) => void;
}) {
  const count = useAppState((s) => s.modules.length);
  const [name, setName] = useState('');
  const [code, setCode] = useState('');
  const [color, setColor] = useState<string | null>(null);
  const [speed, setSpeed] = useState(2);
  const [overhead, setOverhead] = useState(35);
  const [priority, setPriority] = useState<1 | 2 | 3>(2);

  const submit = () => {
    if (!name.trim()) return;
    const id = actions.addModule({
      name: name.trim(),
      code: code.trim() || undefined,
      color: color ?? MODULE_COLORS[count % MODULE_COLORS.length],
      priority,
      playbackSpeed: speed,
      overhead: overhead / 100,
    });
    onAdded(id);
    setName('');
    setCode('');
    setColor(null);
    onClose();
  };

  return (
    <Modal open={open} onClose={onClose} title="Add module" width={440}>
      <form
        className="space-y-4"
        onSubmit={(e) => {
          e.preventDefault();
          submit();
        }}
      >
        <div className="grid grid-cols-[1fr_96px] gap-2">
          <label className="block">
            <span className="label">Name</span>
            <input autoFocus className="input w-full mt-1" value={name} onChange={(e) => setName(e.target.value)} placeholder="Social Psychology" />
          </label>
          <label className="block">
            <span className="label">Code</span>
            <input className="input w-full mt-1" value={code} onChange={(e) => setCode(e.target.value)} placeholder="PS111" />
          </label>
        </div>
        <div>
          <span className="label">Colour</span>
          <div className="mt-2">
            <Swatches value={color ?? MODULE_COLORS[count % MODULE_COLORS.length]} onChange={setColor} colors={MODULE_COLORS} />
          </div>
        </div>
        <div className="grid grid-cols-2 gap-3">
          <label className="block">
            <span className="label">Speed (x)</span>
            <input type="number" min={1} max={3} step={0.25} className="input w-full mt-1 num" value={speed} onChange={(e) => setSpeed(Math.min(3, Math.max(1, +e.target.value || 1)))} />
          </label>
          <label className="block">
            <span className="label">Notes and pausing (%)</span>
            <input type="number" min={0} max={100} className="input w-full mt-1 num" value={overhead} onChange={(e) => setOverhead(Math.min(100, Math.max(0, +e.target.value || 0)))} />
          </label>
        </div>
        <div>
          <span className="label">Priority</span>
          <div className="mt-1">
            <Segmented
              options={[
                { value: '1', label: 'Low' },
                { value: '2', label: 'Normal' },
                { value: '3', label: 'High' },
              ]}
              value={String(priority)}
              onChange={(v) => setPriority(+v as 1 | 2 | 3)}
            />
          </div>
        </div>
        <div className="flex justify-end gap-2 pt-1">
          <button type="button" className="btn" onClick={onClose}>
            Cancel
          </button>
          <button type="submit" className="btn-primary" disabled={!name.trim()}>
            Add module
          </button>
        </div>
      </form>
    </Modal>
  );
}
