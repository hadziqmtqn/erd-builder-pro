import { describe, expect, it } from 'vitest';
import {
  columnDefaultOptions,
  columnDefaultPatch,
  CUSTOM_COLUMN_DEFAULT,
  editableTextColumnDefault,
  NO_COLUMN_DEFAULT,
  serializeColumnDefault,
} from '../db-client-default-options';

describe('columnDefaultOptions', () => {
  it('limits defaults by column type while preserving an existing value', () => {
    expect(columnDefaultOptions('TIMESTAMPTZ', true, 'now()')).toEqual([
      { value: NO_COLUMN_DEFAULT, label: 'No default' },
      { value: 'NULL', label: 'NULL' },
      { value: 'CURRENT_TIMESTAMP', label: 'CURRENT_TIMESTAMP' },
      { value: 'now()', label: 'now() (current)' },
    ]);
    expect(columnDefaultOptions('VARCHAR(255)', false)).toEqual([
      { value: NO_COLUMN_DEFAULT, label: 'No default' },
      { value: CUSTOM_COLUMN_DEFAULT, label: 'Custom value…' },
    ]);
    expect(editableTextColumnDefault("'member'::text")).toBe('member');
    expect(editableTextColumnDefault("'abc'::bpchar")).toBe('abc');
    expect(editableTextColumnDefault('NULL::character varying')).toBe('NULL');
    expect(serializeColumnDefault('TEXT', "O'Reilly")).toBe("'O''Reilly'");
  });

  it('sends a default only when it changed or the server cannot keep it by itself', () => {
    const text = { type: 'text', column_default: 'member', default_sql: "(_utf8mb4'member')" };
    expect(columnDefaultPatch(text, 'text', 'member')).toBeUndefined();
    expect(columnDefaultPatch(text, 'text', 'admin')).toBe("'admin'");
    expect(columnDefaultPatch(text, 'text', '')).toBe('');
    expect(columnDefaultPatch({ type: 'varchar', column_default: '', default_sql: "''" }, 'longtext', '')).toBeUndefined();
    expect(columnDefaultPatch({ type: 'varbinary', column_default: '', default_sql: "''" }, 'VARBINARY(8)', '')).toBeUndefined();
    expect(columnDefaultPatch({ type: 'varchar', full_type: 'varchar(20)', column_default: '', default_sql: "''" }, 'INT', '')).toBe('');
    expect(columnDefaultPatch({ column_default: "'member'::text" }, 'text', 'member')).toBe("'member'");
    expect(columnDefaultPatch({ column_default: 'CURRENT_TIMESTAMP' }, 'timestamp', 'CURRENT_TIMESTAMP')).toBe('CURRENT_TIMESTAMP');
    expect(columnDefaultPatch({ type: 'timestamp with time zone', column_default: 'now()', default_sql: 'now()' }, 'timestamp with time zone', 'now()')).toBeUndefined();
    expect(columnDefaultPatch({ type: 'timestamp with time zone', column_default: 'now()', default_sql: 'now()' }, 'timestamp(3) with time zone', 'now()')).toBeUndefined();
    expect(columnDefaultPatch({ type: 'timestamp with time zone', column_default: 'now()', default_sql: 'now()' }, 'date', 'now()')).toBe('now()');
    expect(columnDefaultPatch({ type: 'character varying', full_type: 'character varying(20)', column_default: "'a'::character varying", default_sql: "'a'::character varying" }, 'TEXT', 'a')).toBeUndefined();
    expect(columnDefaultPatch({ type: 'integer', column_default: null, default_sql: null }, 'integer', '')).toBe('');
    expect(columnDefaultPatch(null, 'text', '')).toBe('');
  });
});
