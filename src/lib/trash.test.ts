import { describe, expect, it } from 'vitest';
import { countText, deletedText, deleteText, filtersIn, findInTrash, lockText, placeText, withProjectText, type TrashItem, type TrashType } from './trash';

const item = (type: TrashType, name: string, rest: Partial<TrashItem> = {}): TrashItem => ({
  type, id: name, uid: name, name, lock: null, deleted_by: null, deleted_at: null, deleted_forever_on: null, project_id: 1, project_name: 'Shop', is_project_in_trash: false, ...rest,
});
const catalog = item('project', 'Old catalog', {
  project_name: null, all_file_count: 3,
  files: [{ type: 'erd', id: 1, uid: '1', name: 'Catalog schema', lock: null }, { type: 'drawings', id: 2, uid: '2', name: 'Sketch', lock: null }],
});
const items = [item('notes', 'Interview'), catalog, item('db-client', 'Trial warehouse', { project_name: null })];
const found = (search: string, filter: Parameters<typeof findInTrash>[2] = 'all') => findInTrash(items, search, filter).map(({ item: { name }, files, isInside }) => [name, files.map(file => file.name), isInside]);

describe('the list (ERD-014.22)', () => {
  it('finds files inside a Project too, and then shows only those', () => {
    expect(found(' SKETCH ')).toEqual([['Old catalog', ['Sketch'], true]]);
    expect(found('catalog')).toEqual([['Old catalog', ['Catalog schema', 'Sketch'], false]]);
    expect(found('', 'erd')).toEqual([['Old catalog', ['Catalog schema'], true]]);
    expect(found('', 'project')).toEqual([['Old catalog', ['Catalog schema', 'Sketch'], false]]);
    expect(found('invoice')).toEqual([]);
  });

  it('offers only the types that are there, also inside a Project', () => {
    expect(filtersIn(items)).toEqual(['all', 'project', 'erd', 'notes', 'drawings', 'db-client']);
    expect(filtersIn([])).toEqual(['all']);
  });

  it('says when something was deleted in short words', () => {
    const now = new Date(2027, 0, 2, 21, 0);
    const at = (date: Date) => deletedText(date.toISOString(), now);
    expect([at(now), at(new Date(2027, 0, 2, 9, 12)), at(new Date(2027, 0, 1, 23, 59)), at(new Date(2026, 11, 28)), deletedText(null, now)])
      .toEqual(['Just now', 'Today, 09:12', 'Yesterday, 23:59', '28 Dec 2026', '']);
  });

  it('names the place, the lock and the days of the server', () => {
    expect(items.map(placeText)).toEqual(['Shop', 'Project, 2 files', 'General']);
    expect(lockText({ lock: 'creator', deleted_by: 'Mia' })).toEqual({ label: 'Mia only', title: 'Only Mia can restore or delete this' });
    expect([countText(7, 0), countText(1, 14), countText(0, 30)]).toEqual(['7 items. They stay here until you delete them forever.', '1 item. Each one is deleted forever after 14 days.', '']);
  });
});

describe('the questions', () => {
  it('say what is lost, with every file of the Project', () => {
    expect(deleteText([items[0]], false)).toEqual({ title: 'Delete Interview forever?', message: 'Its comments and versions are deleted too. This cannot be undone.' });
    expect(deleteText([catalog], false).message).toBe('Its 3 files are deleted too, with their comments and versions. This cannot be undone.');
    expect(deleteText(items.slice(0, 2), false)).toEqual({ title: 'Delete 2 items forever?', message: 'Their comments and versions are deleted too. This cannot be undone.' });
  });

  it('say that the database of a DB Client stays', () => {
    expect(deleteText([items[2]], false).message).toBe('Only this file is deleted. The database it opens stays as it is.');
    expect(deleteText(items, true)).toEqual({ title: 'Empty Trash?', message: '3 items are deleted forever. Their comments and versions are deleted too. This cannot be undone. Databases stay as they are.' });
    expect(deleteText([items[0]], true).message).toMatch(/^1 item is deleted forever\. /);
  });

  it('say that the Project comes back with its file', () => {
    const text = (files: number) => withProjectText('Sketch', 'Old catalog', files).message;
    expect(text(5)).toBe('Sketch belongs to this project, so the project comes back with it. The other 5 files stay in Trash.');
    expect(text(1)).toMatch(/The other file stays in Trash\.$/);
    expect(text(0)).toMatch(/comes back with it\.$/);
  });
});
