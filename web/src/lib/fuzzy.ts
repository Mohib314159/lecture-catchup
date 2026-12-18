/**
 * Small fuzzy matcher for the command palette. Characters must appear in order; matches at
 * word starts and consecutive runs score higher. Returns null when there is no match.
 */
export interface FuzzyResult {
  score: number;
  /** Indices of matched characters in the target, for highlighting. */
  indices: number[];
}

export function fuzzy(query: string, target: string): FuzzyResult | null {
  const q = query.trim().toLowerCase();
  if (!q) return { score: 0, indices: [] };
  const t = target.toLowerCase();

  // Whole-substring hit is always best.
  const sub = t.indexOf(q);
  if (sub >= 0) {
    const atWord = sub === 0 || /[\s\-·/]/.test(t[sub - 1]);
    return {
      score: 1000 - sub + (atWord ? 200 : 0) - t.length * 0.1,
      indices: Array.from({ length: q.length }, (_, i) => sub + i),
    };
  }

  const indices: number[] = [];
  let score = 0;
  let ti = 0;
  let prev = -2;
  for (const ch of q) {
    if (ch === ' ') continue;
    let found = -1;
    // prefer a word-start occurrence ahead of the plain next occurrence
    for (let j = ti; j < t.length; j++) {
      if (t[j] === ch && (j === 0 || /[\s\-·/]/.test(t[j - 1]))) {
        found = j;
        break;
      }
    }
    const plain = t.indexOf(ch, ti);
    if (found < 0 || (plain >= 0 && plain === prev + 1)) found = plain;
    if (found < 0) return null;
    const wordStart = found === 0 || /[\s\-·/]/.test(t[found - 1]);
    score += 10 + (wordStart ? 25 : 0) + (found === prev + 1 ? 15 : 0) - Math.min(10, found - ti);
    indices.push(found);
    prev = found;
    ti = found + 1;
  }
  return { score: score - t.length * 0.1, indices };
}
