/** Plurals that do not follow the endings below. */
const IRREGULAR: Record<string, string> = {
  people: 'person', children: 'child', men: 'man', women: 'woman', statuses: 'status', buses: 'bus', campuses: 'campus',
  bonuses: 'bonus', viruses: 'virus', indices: 'index', movies: 'movie', cookies: 'cookie', caches: 'cache',
};
/** Words that end like a plural and are none. Half of them are Indonesian. */
const SAME = /^(akses|proses|sukses|ekspres|teks|indeks|kompleks|konteks|series|species|news)$/;
/** English plurals on "as". Any other word with that ending is Indonesian and stays whole: kelas, tugas, fasilitas. */
const PLURAL_AS = /^(areas|ideas|schemas|cameras|quotas|agendas|personas|formulas|visas|pizzas)$/;

/**
 * The name of one row of a table: `categories` is `category`, and `order_items` is `order_item`. Only English plurals
 * lose their ending. Not the rule of the SQL export (`singularize`), which also cuts words such as `kelas`.
 */
export function singularTableName(name: string): string {
  const start = name.lastIndexOf('_') + 1;
  const head = name.slice(0, start), word = name.slice(start), lower = word.toLowerCase();
  const cut = (letters: number) => head + word.slice(0, word.length - letters);
  if (Object.hasOwn(IRREGULAR, lower)) return head + IRREGULAR[lower];
  if (lower.length < 4 || SAME.test(lower)) return name;
  if (lower.endsWith('ies')) return `${cut(3)}y`;
  if (/(ss|x|ch|sh|zz)es$/.test(lower)) return cut(2);
  if (/(ss|us|is)$/.test(lower)) return name;
  if (lower.endsWith('as')) return PLURAL_AS.test(lower) ? cut(1) : name;
  return lower.endsWith('s') ? cut(1) : name;
}
