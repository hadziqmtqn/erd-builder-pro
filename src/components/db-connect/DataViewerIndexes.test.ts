import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';

// The real dialog renders into the page, which this test does not have.
vi.mock('@/components/ConfirmModal', () => ({ default: ({ message }: { message: string }) => message }));

import { primaryKeyColumnsAfterColumnDelete, uniqueIndexesDroppedWithColumn } from '../../../shared/db-client-indexes';
import { DataViewerConfirmModal } from './DataViewerConfirmModal';
import { DataViewerStructureIndexFields } from './DataViewerStructureIndexFields';

describe('index form', () => {
  const definition = 'CREATE UNIQUE INDEX i ON public.users USING btree (email, lower(status))';
  const render = (draft: object) => renderToStaticMarkup(createElement(DataViewerStructureIndexFields, {
    target: { kind: 'index', indexName: 'i' }, draft: { indexName: 'i', indexColumns: ['email'], indexUnique: true, indexAlgorithm: 'btree', indexDefinition: '', ...draft } as any, tableColumns: [{ name: 'email' }], setDraft: vi.fn(),
  }));

  it('offers only the name of an index that is more than its columns', () => {
    const html = render({ indexColumns: [], indexDefinition: definition });
    expect(html).toContain(definition);
    expect(html).toContain('value="i"');
    for (const field of ['Unique', 'Algorithm', 'Columns']) expect(html).not.toContain(`>${field}<`);
  });

  it('offers every field of any other index', () => {
    const html = render({});
    for (const field of ['Unique', 'Algorithm', 'Columns']) expect(html).toMatch(new RegExp(`>${field}<`));
    expect(html).not.toContain('Definition');
  });
});

describe('Delete Column dialog', () => {
  const table = {
    indexes: [
      { name: 'PRIMARY', is_unique: true, is_primary: true, column_name: 'id,email' },
      { name: 'email_status', is_unique: true, column_name: 'email,status' },
      { name: 'email_lower', is_unique: true, column_name: '(`email`, (lower(`status`)))', columns: ['email', null] },
      { name: 'email_only', is_unique: true, column_name: 'email' },
      { name: 'status_email', is_unique: false, column_name: 'status,email' },
    ],
  };
  const message = (dbType: string, column: string) => renderToStaticMarkup(createElement(DataViewerConfirmModal, {
    action: 'column', onCancel: vi.fn(), onDeleteRecords: vi.fn(), onDeleteStructure: vi.fn(), droppedIndexes: uniqueIndexesDroppedWithColumn(dbType, table, column), remainingPrimaryKey: primaryKeyColumnsAfterColumnDelete(dbType, table, column),
  }));

  it('names the UNIQUE indexes that MySQL would keep on the other columns', () => {
    expect(message('mysql', 'status')).toBe('This column and its data will be permanently deleted, together with the UNIQUE index email_status that uses it.');
    expect(message('mysql', 'email')).toBe('This column and its data will be permanently deleted, together with the UNIQUE indexes email_status, email_lower that use it. The primary key of this table becomes (id).');
    expect(message('mysql', 'id')).toBe('This column and its data will be permanently deleted. The primary key of this table becomes (email).');
    expect(message('postgresql', 'email')).toBe('This column and its data will be permanently deleted.');
  });

  it('says what MySQL leaves in a composite primary key when one column is deleted', () => {
    const teamTable = { indexes: [{ name: 'PRIMARY', is_primary: true, column_name: 'team_id,user_id' }] };
    const teamMessage = (dbType: string, column: string) => renderToStaticMarkup(createElement(DataViewerConfirmModal, {
      action: 'column', onCancel: vi.fn(), onDeleteRecords: vi.fn(), onDeleteStructure: vi.fn(), droppedIndexes: [],
      remainingPrimaryKey: primaryKeyColumnsAfterColumnDelete(dbType, teamTable, column),
    }));
    expect(teamMessage('mysql', 'user_id')).toBe('This column and its data will be permanently deleted. The primary key of this table becomes (team_id).');
    expect(teamMessage('mysql', 'team_id')).toBe('This column and its data will be permanently deleted. The primary key of this table becomes (user_id).');
    expect(teamMessage('mysql', 'role')).toBe('This column and its data will be permanently deleted.');
    expect(teamMessage('postgresql', 'user_id')).toBe('This column and its data will be permanently deleted.');
  });
});
