// Small fuzzy matcher for the palette, slash menu and @ files. Our own, no dependency.
// Subsequence match; bonuses for a match at the start, after a separator, and for runs of adjacent letters.
export function fuzzy(query: string, target: string): number {
  const q = query.toLowerCase().replace(/\s+/g, ""), s = target.toLowerCase();
  if (!q) return 1;
  let score = 0, qi = 0, prev = -2;
  for (let i = 0; i < s.length && qi < q.length; i++) {
    if (s[i] !== q[qi]) continue;
    let p = 1;
    if (i === 0) p += 8; else if (/[\s/._\-:·@]/.test(s[i - 1])) p += 5;
    if (prev === i - 1) p += 4;
    score += p; prev = i; qi++;
  }
  if (qi < q.length) return 0;
  return score;
}
/** Which characters of target the query matched (for lighting them up). */
export function marks(query: string, target: string): Set<number> {
  const q = query.toLowerCase().replace(/\s+/g, ""), s = target.toLowerCase(), out = new Set<number>(); let qi = 0;
  for (let i = 0; i < s.length && qi < q.length; i++) if (s[i] === q[qi]) { out.add(i); qi++; }
  return qi === q.length ? out : new Set();
}
/** Rank items by fuzzy score on name; fall back to plain words in the hint. Stable for equal scores. */
export function rank<T>(q: string, items: T[], name: (x: T) => string, hint: (x: T) => string = () => ""): T[] {
  const words = q.toLowerCase().split(/\s+/).filter(Boolean);
  return items.map((x, i) => {
    let s = fuzzy(q, name(x));
    if (!s && words.length && words.every(w => hint(x).toLowerCase().includes(w))) s = 0.5;
    return { x, s, i };
  }).filter(r => r.s > 0).sort((a, b) => b.s - a.s || a.i - b.i).map(r => r.x);
}
