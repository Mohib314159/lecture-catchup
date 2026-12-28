import { CalendarCheck2, CalendarRange, ChartLine, Inbox, Layers, Library, NotebookPen, RotateCcw, Settings2, type LucideIcon } from 'lucide-react';
import type { Route } from '../../router';

export interface NavItem {
  route: Route;
  label: string;
  icon: LucideIcon;
  /** Number key that opens it. */
  key: string;
  /** Second key after G. */
  g: string;
}

export const NAV: NavItem[] = [
  { route: 'today', label: 'Today', icon: CalendarCheck2, key: '1', g: 'T' },
  { route: 'plan', label: 'Plan', icon: CalendarRange, key: '2', g: 'P' },
  { route: 'backlog', label: 'Backlog', icon: Layers, key: '3', g: 'B' },
  { route: 'insights', label: 'Insights', icon: ChartLine, key: '4', g: 'I' },
  { route: 'library', label: 'Library', icon: Library, key: '5', g: 'L' },
  { route: 'notes', label: 'Notes', icon: NotebookPen, key: '6', g: 'N' },
  { route: 'inbox', label: 'Inbox', icon: Inbox, key: '7', g: 'A' },
  { route: 'revisit', label: 'Revisit', icon: RotateCcw, key: '9', g: 'R' },
  { route: 'settings', label: 'Settings', icon: Settings2, key: '8', g: 'S' },
];

export const TITLES: Record<Route, string> = {
  today: 'Today',
  plan: 'Plan',
  backlog: 'Backlog',
  insights: 'Insights',
  settings: 'Settings',
  library: 'Library',
  notes: 'Notes',
  inbox: 'Inbox',
  search: 'Search',
  sheet: 'Problem sheet',
  revisit: 'Revisit',
  exam: 'Exam priorities',
  transcript: 'Transcript',
  welcome: 'Welcome',
  damage: 'Damage report',
  cooked: "I'm cooked",
  recap: 'Recap',
};
