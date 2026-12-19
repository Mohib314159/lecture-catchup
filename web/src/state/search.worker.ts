/** Search index worker: keeps the index off the main thread. Protocol is defined in state/search.ts. */
import { SearchIndex, type SearchDoc, type SearchFilters } from '@core/search';

type In =
  | { type: 'apply'; id: number; upsert: SearchDoc[]; remove: string[] }
  | { type: 'query'; id: number; q: string; filters: SearchFilters };

const index = new SearchIndex();

self.onmessage = (e: MessageEvent<In>) => {
  const m = e.data;
  try {
    if (m.type === 'apply') {
      for (const id of m.remove) index.remove(id);
      for (const d of m.upsert) index.add(d);
      self.postMessage({ id: m.id, ok: true });
    } else {
      self.postMessage({ id: m.id, ok: true, hits: index.search(m.q, m.filters) });
    }
  } catch (err) {
    self.postMessage({ id: m.id, ok: false, error: String(err) });
  }
};
