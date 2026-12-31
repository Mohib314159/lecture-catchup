/** Store copy: what the small dot in the menu says about the sites. Having none connected is a normal way to use it, not a fault. */
import type { SiteName } from '@core';

export function sitesText(site: Readonly<Record<SiteName, boolean>>, classes: number, courses: number): { text: string; on: boolean } {
  const on = [courses > 0 ? 'Moodle' : '', classes > 0 ? `${classes} Echo360 ${classes === 1 ? 'class' : 'classes'}` : ''].filter(Boolean);
  if (on.length) return { text: `Connected: ${on.join(' and ')}`, on: true };
  if (site.echo) return { text: 'Echo360 connected, no classes added yet', on: false };
  if (site.moodle) return { text: 'Moodle connected, nothing read yet', on: false };
  return { text: 'No site connected. You can connect one in Settings', on: false };
}
