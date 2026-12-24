import { dismissToast, useToast } from '../../lib/toast';
import { useBarRoom, useSessionBarSpace } from '../session';

export function ToastHost() {
  const t = useToast();
  // Above the study session bar when there is one, and beside the open ChatGPT panel, never on top of either.
  const bar = useSessionBarSpace();
  const room = useBarRoom();
  if (!t) return null;
  return (
    <div
      className="pointer-events-none fixed left-0 bottom-20 z-[60] flex justify-center px-3 md:bottom-6"
      style={{ right: room.hidden ? 0 : room.right, transform: bar ? `translateY(-${bar}px)` : undefined }}
    >
      <div
        key={t.id}
        role="status"
        className="lc-toast pointer-events-auto flex h-12 max-w-full items-center gap-5 rounded-md bg-ink px-5 font-display text-[15px] font-semibold text-canvas shadow-pop"
        style={{ animation: 'lc-toast 150ms cubic-bezier(0.2, 0.8, 0.2, 1)' }}
      >
        <span className="truncate">{t.text}</span>
        {t.action && (
          <button
            type="button"
            className="-mr-2 h-10 px-2 font-bold underline decoration-2 underline-offset-4 hover:no-underline focus-visible:outline-canvas"
            onClick={() => {
              t.action!.run();
              dismissToast();
            }}
          >
            {t.action.label}
          </button>
        )}
        <style>{`@keyframes lc-toast{from{opacity:0;transform:translateY(4px)}to{opacity:1;transform:none}}`}</style>
      </div>
    </div>
  );
}
