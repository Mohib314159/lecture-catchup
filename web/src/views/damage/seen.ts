/** Whether a new install has still to be told that its count is in. This device only, like the welcome. */
const KEY = 'lc:damage';

function read(): string | null {
  try {
    return localStorage.getItem(KEY);
  } catch {
    return null;
  }
}
function write(v: string) {
  try {
    localStorage.setItem(KEY, v);
  } catch {
    /* no storage: it is simply not offered */
  }
}

export const isDamageDue = () => read() === 'due';

/** Called once, when a new install is sent to the first screens. */
export const damageDue = () => {
  if (!read()) write('due');
};

export const damageSeen = () => {
  if (isDamageDue()) write('seen');
};
