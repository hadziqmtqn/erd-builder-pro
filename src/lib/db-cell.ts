/**
 * A value of a row that the DB Client reads, as it travels through JSON to the browser and back. Dates, exact numbers
 * and every other value that JavaScript would change stay the text that the database gives (BUG-193). A value that is
 * more than its text is an object.
 */
export type DbCell =
  | null | boolean | number | string
  /** Bytes. `text` is what people read when the bytes are a MySQL geometry. */
  | { hex: string; text?: string }
  /** A SQLite number that JSON would change: an integer beyond 2^53, a REAL such as 1.0, or infinity. */
  | { number: string }
  /** A JSON column, as the database writes it. */
  | { json: string }
  /** A PostgreSQL array: its text, and its items, each of them a cell or a nested array, for a JSON document. */
  | { array: string; items: unknown[] };

/** The text that people see and edit. */
export function cellText(value: unknown): string {
  if (value === null || value === undefined) return '';
  if (typeof value !== 'object') return String(value);
  const cell = value as Record<string, any>;
  if (typeof cell.hex === 'string') return cell.text ?? `0x${cell.hex}`;
  return cell.number ?? cell.json ?? cell.array ?? JSON.stringify(value);
}

/** The value inside a JSON document. JSON columns and arrays stay nested, and a number that JSON readers would round is text. */
export function cellJson(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(cellJson).join(',')}]`;
  if (value !== null && typeof value === 'object') {
    const cell = value as Record<string, any>;
    if (typeof cell.json === 'string') return cell.json;
    if (Array.isArray(cell.items)) return cellJson(cell.items);
    if (typeof cell.number === 'string' && Number.isSafeInteger(Number(cell.number))) return String(Number(cell.number));
    return JSON.stringify(cellText(value));
  }
  return JSON.stringify(value ?? null);
}
