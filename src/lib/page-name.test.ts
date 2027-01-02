import { describe, expect, it } from 'vitest';
import { pageName } from './page-name';

const names = { featureLabel: 'ERD Builder', breadcrumbLabel: null, projectName: null };
describe('pageName', () => {
  it.each([['/', 'Dashboard'], ['/table/notes', 'Notes'], ['/table/flowchart', 'Flowcharts'], ['/trash', 'Trash'], ['/library/templates', 'Library'], ['/teams/4', 'Team management']])('names %s', (path, name) => {
    expect(pageName(path, names)).toBe(name);
  });
  it('uses the name of the Project once it is known', () => {
    expect(pageName('/projects/p1', { ...names, projectName: 'Toko Online' })).toBe('Toko Online');
    expect(pageName('/projects/p1', names)).toBe('');
  });
  it('falls back to the label of the feature', () => {
    expect(pageName('/db-client/x', { ...names, breadcrumbLabel: 'mutasi_stok' })).toBe('mutasi_stok');
    expect(pageName('/somewhere', names)).toBe('ERD Builder');
  });
});
