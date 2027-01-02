/** What a word in a name can follow, such as the "items" of `order_items` and "Order items". */
export const BEFORE_A_WORD = [" ", "_", "-", "("] as const;

/** Where `name` has the text someone is looking for: first at its start, then at the start of a word, then anywhere. -1 when it has not. */
export function matchStart(name: string, query: string): number {
  const text = name.toLowerCase();
  const wanted = query.toLowerCase();
  if (!wanted || text.startsWith(wanted)) return wanted ? 0 : -1;
  const words = BEFORE_A_WORD.map(before => text.indexOf(before + wanted)).filter(index => index >= 0);
  return words.length ? Math.min(...words) + 1 : text.indexOf(wanted);
}

/** How well a name fits: 0 at its start, 1 at the start of a word, 2 inside a word. -1 when it does not fit. */
export function nameRank(name: string, query: string): -1 | 0 | 1 | 2 {
  const start = matchStart(name, query);
  if (start <= 0) return start as -1 | 0;
  return (BEFORE_A_WORD as readonly string[]).includes(name.toLowerCase()[start - 1]) ? 1 : 2;
}
