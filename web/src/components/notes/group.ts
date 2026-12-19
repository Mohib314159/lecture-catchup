import type { AppState, NoteTarget } from '@core';

export interface Group<T> {
  key: string;
  /** null for the general bucket. */
  moduleId: string | null;
  moduleName: string;
  color: string | null;
  subs: { key: string; title: string; order: number; target?: NoteTarget; items: T[] }[];
  count: number;
}

type Lite = Pick<AppState, 'modules' | 'lectures' | 'sheets'>;

/** Module -> lecture / sheet / other, in module order then lecture index. Items keep their input order inside a sub-group. */
export function groupByModule<T>(s: Lite, items: T[], targetOf: (x: T) => NoteTarget): Group<T>[] {
  const mods = new Map<string, Group<T>>();
  const general: Group<T> = { key: 'general', moduleId: null, moduleName: 'General', color: null, subs: [], count: 0 };
  for (const x of items) {
    const t = targetOf(x);
    let moduleId: string | undefined;
    let subKey = '';
    let title = '';
    let order = 1e6;
    let subTarget: NoteTarget | undefined;
    if (t.kind === 'lecture') {
      const l = s.lectures.find((y) => y.id === t.id);
      moduleId = l?.moduleId;
      subKey = `l:${t.id}`;
      title = l ? `Lecture ${l.index}${l.title && !/^lecture\s*\d+$/i.test(l.title) ? ` · ${l.title}` : ''}` : 'Unknown lecture';
      order = l?.index ?? 1e5;
      subTarget = { kind: 'lecture', id: t.id };
    } else if (t.kind === 'sheet') {
      const sh = s.sheets.find((y) => y.id === t.id);
      moduleId = sh?.moduleId;
      subKey = `s:${t.id}`;
      title = sh?.title ?? 'Unknown sheet';
      order = 1e4;
      subTarget = { kind: 'sheet', id: t.id };
    } else if (t.kind === 'module') {
      moduleId = s.modules.some((m) => m.id === t.id) ? t.id : undefined;
      subKey = 'module';
      title = 'Module notes';
      order = -1;
    } else if (t.kind === 'resource') {
      subKey = `r:${t.id}`;
      title = 'PDF';
      order = 2e4;
      subTarget = { kind: 'resource', id: t.id };
    } else {
      subKey = 'general';
      title = 'General';
    }
    let g = general;
    const m = moduleId ? s.modules.find((y) => y.id === moduleId) : undefined;
    if (m) {
      g = mods.get(m.id) ?? { key: m.id, moduleId: m.id, moduleName: m.name, color: m.color, subs: [], count: 0 };
      mods.set(m.id, g);
    }
    let sub = g.subs.find((y) => y.key === subKey);
    if (!sub) {
      sub = { key: subKey, title: g === general && subKey === 'general' ? 'Not tied to a module' : title, order, target: subTarget, items: [] };
      g.subs.push(sub);
    }
    sub.items.push(x);
    g.count++;
  }
  const out = s.modules.filter((m) => mods.has(m.id)).map((m) => mods.get(m.id)!);
  for (const g of out) g.subs.sort((a, b) => a.order - b.order || a.title.localeCompare(b.title));
  if (general.count) {
    general.subs.sort((a, b) => a.order - b.order);
    out.push(general);
  }
  return out;
}
