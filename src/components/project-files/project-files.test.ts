import { describe, expect, it } from 'vitest';
import { fileColumns } from './columns';
import { timeInSentence, toProjectFile } from './project-file';

describe('the columns of the Project page (ERD-014.5)', () => {
  const labels = (isTeam: boolean, isShown: boolean) => fileColumns(isTeam).filter(column => !isShown || column.defaultVisible).map(column => column.label);

  it('shows the time of the last change from the start, and who made a file only in a Team', () => {
    expect(labels(false, true)).toEqual(['Name', 'Type', 'Updated', 'Actions']);
    expect(labels(true, true)).toEqual(['Name', 'Type', 'Made by', 'Updated', 'Actions']);
  });

  it('offers Status only in a Team', () => {
    expect(labels(false, false)).not.toContain('Status');
    expect(labels(true, false)).toContain('Status');
  });
});

describe('toProjectFile (ERD-014.5)', () => {
  const context = { userId: 'ana', projectName: 'Shop' };

  it('names the teammate who made a file, and the user "You"', () => {
    const row = { type: 'erd', id: 3, uid: 'e-3', name: 'Shop schema', project_id: 1, updated_at: '2027-01-02T00:00:00Z' } as const;
    expect(toProjectFile({ ...row, user_id: 'budi', user: { name: 'Budi', email: 'budi@example.test' } } as any, context)).toMatchObject({ title: 'Shop schema', creator: 'Budi', projectId: '1', projectName: 'Shop' });
    expect(toProjectFile({ ...row, user_id: 'ana' } as any, context).creator).toBe('You');
    expect(toProjectFile({ ...row, user_id: null } as any, context).creator).toBe('Unknown');
  });

  it('uses the time of creation for a file that was never changed', () => {
    expect(toProjectFile({ type: 'notes', id: 1, title: '', created_at: '2027-01-01T00:00:00Z' } as any, context)).toMatchObject({ uid: '1', title: 'Untitled', updatedAt: '2027-01-01T00:00:00Z' });
  });

  it('writes a time inside a sentence with a small letter', () => {
    expect(['Just now', 'Yesterday', '5 minutes ago', '24 Dec 2026'].map(timeInSentence)).toEqual(['just now', 'yesterday', '5 minutes ago', '24 Dec 2026']);
  });
});
