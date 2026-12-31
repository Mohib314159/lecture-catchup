import { STORE_EDITION } from '@core';

/** What the tour says, and which part of the real page each stop points at. A stop whose part is missing is skipped. */
export interface TourStop {
  id: string;
  title: string;
  body: string;
  /** The part to light up; none for a stop about something on another page. */
  find?: () => HTMLElement | null;
  /** What sits on a lecture is drawn in the card, since it is not on this page. */
  picture?: 'lecture';
}

/** The first match that is on screen: phones and laptops have different menus, and only one of them shows. */
function shown(selector: string, ok: (el: HTMLElement) => boolean = () => true): HTMLElement | null {
  for (const el of document.querySelectorAll<HTMLElement>(selector)) if (ok(el) && el.getClientRects().length > 0) return el;
  return null;
}

export const STOPS: TourStop[] = [
  {
    id: 'finding',
    ...(STORE_EDITION
      ? { title: 'Your plan starts here', body: 'Say what you have to watch, or connect a site that knows. Then this page turns into your list for today.' }
      : { title: 'Your modules turn up here', body: 'It reads Moodle first, then your recordings, and this page fills in by itself. If it needs you, the button is here.' }),
    find: () => shown('.lc-find'),
  },
  {
    id: 'next',
    title: 'Start here',
    body: 'This is the one thing to do next. The big button opens it where you stopped.',
    find: () => shown('section[aria-label="Next up"]'),
  },
  {
    id: 'list',
    title: 'Then these',
    body: "The rest of today, sized to your hours. Tick things off here. Anything you miss moves to another day.",
    find: () => shown('section[aria-label="Today\'s list"]'),
  },
  {
    id: 'short',
    title: 'Busy day?',
    body: "Say how long you've got and it picks what to do first.",
    find: () => shown('button', (b) => b.textContent === 'Short on time?'),
  },
  {
    id: 'finish',
    title: "When you'll be caught up",
    body: 'This date moves as you work. Click it to see each module.',
    find: () => shown('[aria-label="Finish date"]'),
  },
  {
    id: 'menu',
    title: 'Everything else',
    body: 'Modules has every lecture and sheet (worksheets, seminar tasks, coursework). Library has your PDFs, and Insights shows how it is going.',
    find: () => shown('nav[aria-label="Main"]'),
  },
  {
    id: 'search',
    title: 'Find anything',
    body: 'Searches your lectures, your notes and the words inside your PDFs.',
    find: () => shown('button[aria-label^="Search"]'),
  },
  {
    id: 'lecture',
    title: 'When you open a lecture on Echo360',
    body: 'This dot sits in the corner. Point at it to see the time left, or to save a note, a bookmark or a "lost me here" at that exact minute.',
    picture: 'lecture',
  },
];

export interface Box {
  x: number;
  y: number;
  w: number;
  h: number;
}

const GAP = 18;
const EDGE = 12;

/** Whether the page has drawn something the tour starts from: the next task, or the first screen with nothing on it. */
export const pageReady = (): boolean => STOPS.slice(0, 2).some((s) => !!s.find?.());

/** Where the card goes: below the lit part, else beside it, else above, else inside its lower right corner. */
export function placeCard(t: Box | null, card: { w: number; h: number }, win: { w: number; h: number }): { x: number; y: number } {
  const keepX = (x: number) => Math.min(Math.max(EDGE, x), Math.max(EDGE, win.w - card.w - EDGE));
  const keepY = (y: number) => Math.min(Math.max(EDGE, y), Math.max(EDGE, win.h - card.h - EDGE));
  if (!t) return { x: keepX((win.w - card.w) / 2), y: keepY((win.h - card.h) / 2) };
  // Something as wide as the page starts at the very edge; the card then lines up with the text in it.
  const x = keepX(t.x < EDGE ? t.x + Math.min(64, win.w * 0.044) : t.x);
  if (t.y + t.h + GAP + card.h + EDGE <= win.h) return { x, y: t.y + t.h + GAP };
  if (t.x + t.w + GAP + card.w + EDGE <= win.w) return { x: t.x + t.w + GAP, y: keepY(t.y) };
  if (t.x - GAP - card.w >= EDGE) return { x: t.x - GAP - card.w, y: keepY(t.y) };
  if (t.y - GAP - card.h >= EDGE) return { x, y: t.y - GAP - card.h };
  return { x: keepX(t.x + t.w - card.w - GAP), y: keepY(t.y + t.h - card.h - GAP) };
}
