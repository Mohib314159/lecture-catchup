import { CalendarCheck2, CalendarRange, ChartLine, Layers, Settings2, type LucideIcon } from 'lucide-react';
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
  { route: 'settings', label: 'Settings', icon: Settings2, key: '5', g: 'S' },
];

export const TITLES: Record<Route, string> = {
  today: 'Today',
  plan: 'Plan',
  backlog: 'Backlog',
  insights: 'Insights',
  settings: 'Settings',
};
