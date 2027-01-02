import { describe, expect, it } from 'vitest';
import { commonDefaults } from './column-defaults';

const values = (type: string, extra: { is_pk?: boolean; is_nullable?: boolean } = {}, isForeignKey = false) =>
  commonDefaults({ type, is_pk: false, is_nullable: false, ...extra }, isForeignKey).map(({ value }) => value);

describe('common default values', () => {
  it('fit the type of the column', () => {
    expect(values('VARCHAR')).toEqual([null]);
    expect(values('BOOLEAN')).toEqual([null, 'TRUE', 'FALSE']);
    expect(values('int')).toEqual([null, '0', '1']);
    expect(values('TIMESTAMP')).toEqual([null, 'CURRENT_TIMESTAMP']);
    expect(values('DATE')).toEqual([null, 'CURRENT_DATE']);
  });

  it('offer empty instead of none where the column may be empty', () => {
    expect(values('VARCHAR', { is_nullable: true })).toEqual(['NULL']);
  });

  it('offer no number for a foreign key, because no row 0 or 1 has to exist', () => {
    expect(values('BIGINT', {}, true)).toEqual([null]);
  });

  it('offer nothing for a column that the database numbers itself', () => {
    expect(values('BIGSERIAL')).toEqual([]);
    expect(values('INT', { is_pk: true })).toEqual([]);
  });
});
