/**
 * Waits that end. A browser call (or a page that has been put to sleep) can fail to answer at all: no result and no
 * error. Without a limit, whatever waits for it waits for good, and so does everything queued behind it.
 */

/** The promise's value, or `late` if it takes longer than `ms`. The work itself is not stopped. */
export function within<T, L>(p: Promise<T>, ms: number, late: L): Promise<T | L> {
  return new Promise((resolve, reject) => {
    const t = setTimeout(() => resolve(late), ms);
    p.then(resolve, reject).finally(() => clearTimeout(t));
  });
}

/**
 * How long the app waits for a lecture or page to be opened for it before it opens a plain tab instead. The
 * background part drops the request after the same time, so the page never opens twice.
 */
export const OPEN_LIMIT_MS = 5_000;

/** The same for the buttons on a lecture, where the page then goes to the next lecture by itself. */
export const NAV_LIMIT_MS = 2_500;
