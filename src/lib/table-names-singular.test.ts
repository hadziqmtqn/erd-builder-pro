import { describe, expect, it } from 'vitest';
import { singularTableName } from './table-names-singular';

describe('ERD-014.18 name of one row of a table', () => {
  it.each(Object.entries({
    customers: 'customer', categories: 'category', addresses: 'address', boxes: 'box', courses: 'course', expenses: 'expense',
    people: 'person', children: 'child', statuses: 'status', order_items: 'order_item', product_categories: 'product_category', Users: 'User',
  }))('makes %s singular: %s', (plural, singular) => expect(singularTableName(plural)).toBe(singular));

  it.each(['status', 'campus', 'jenis', 'kelas', 'tugas', 'fasilitas', 'akses', 'proses', 'teks', 'indeks', 'negara', 'news', 'bus', 'constructor', ''])(
    'leaves %s whole', name => expect(singularTableName(name)).toBe(name));
});
