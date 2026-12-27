/**
 * Store copy only: the button on an Echo360 class page that hands its list to Catch-up. Nothing on the page is kept
 * until it is pressed.
 */
const ID = 'lc-add';

const CSS = `
:host { all: initial; }
.bar { position: fixed; right: 20px; bottom: 20px; z-index: 2147483000; display: flex; align-items: center; gap: 4px; padding: 6px; border-radius: 14px;
  background: #120C1C; color: #fff; font: 600 14px/20px system-ui, sans-serif; box-shadow: 0 8px 28px rgb(0 0 0 / .35); }
button { font: inherit; border: 0; border-radius: 10px; padding: 8px 14px; cursor: pointer; background: #BB91FF; color: #120C1C; }
button.close { background: none; color: #cfc3e2; padding: 8px 10px; }
button:hover { filter: brightness(1.08); }
button:focus-visible { outline: 2px solid #fff; outline-offset: 2px; }
span { padding: 8px 12px; }
`;

export interface Offer {
  lectures: number;
  /** The class is in Catch-up already, and the page now says something else. */
  known: boolean;
  add(): Promise<boolean>;
}

let dismissed = false;

/** Set while the button says what became of the press. */
let answering = false;

export function hideOffer(): void {
  if (!answering) document.getElementById(ID)?.remove();
}

/** A new class page starts afresh. */
export function resetOffer(): void {
  dismissed = false;
  answering = false;
  hideOffer();
}

export function offerWords(o: Pick<Offer, 'lectures' | 'known'>): string {
  if (o.known) return 'Update this class in Catch-up';
  return o.lectures === 0 ? 'Add this class to Catch-up' : `Add ${o.lectures === 1 ? 'this lecture' : `these ${o.lectures} lectures`} to Catch-up`;
}

export function showOffer(o: Offer): void {
  if (dismissed || answering || window.top !== window) return;
  hideOffer();
  const host = document.createElement('div');
  host.id = ID;
  const root = host.attachShadow({ mode: 'open' });
  const style = document.createElement('style');
  style.textContent = CSS;
  const bar = document.createElement('div');
  bar.className = 'bar';
  bar.setAttribute('role', 'region');
  bar.setAttribute('aria-label', 'Catch-up');
  const go = document.createElement('button');
  go.type = 'button';
  go.textContent = offerWords(o);
  const close = document.createElement('button');
  close.type = 'button';
  close.className = 'close';
  close.textContent = 'Not now';
  close.addEventListener('click', () => {
    dismissed = true;
    hideOffer();
  });
  go.addEventListener('click', () => {
    go.disabled = true;
    answering = true;
    void o.add().then((ok) => {
      const said = document.createElement('span');
      said.setAttribute('role', 'status');
      said.textContent = ok ? (o.known ? 'Updated in Catch-up' : 'Added to Catch-up') : 'That did not save. Reload this page and try again.';
      bar.replaceChildren(said);
      setTimeout(
        () => {
          answering = false;
          hideOffer();
        },
        ok ? 4000 : 12_000,
      );
    });
  });
  bar.append(go, close);
  root.append(style, bar);
  document.documentElement.append(host);
}
