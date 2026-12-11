/**
 * Plain-language labels for database terms in the ERD editor (ERD-007.2).
 * The database term stays in brackets so an experienced user still recognises it.
 */

export const COLUMN_HINTS = {
  primaryKeyOn: 'Primary key: this column identifies each row. Click to remove',
  primaryKeyOff: 'Make primary key: use this column to identify each row',
  requiredOn: 'Required (NOT NULL): every row must have a value. Click to make it optional',
  requiredOff: 'Optional (NULL allowed): rows may leave this empty. Click to make it required',
  unique: 'No two rows can have the same value in this column.',
  defaultValue: 'Used when a new row is added without a value for this column.',
  comment: 'A note for people reading the schema. It does not change the data.',
} as const;

export type FkAction = 'NO ACTION' | 'CASCADE' | 'SET NULL' | 'SET DEFAULT' | 'RESTRICT';
export type FkEvent = 'on_delete' | 'on_update';

export const FK_ACTION_LABELS: Record<FkEvent, Record<FkAction, string>> = {
  on_delete: {
    'NO ACTION': 'Block the delete (No Action)',
    RESTRICT: 'Block the delete at once (Restrict)',
    CASCADE: 'Delete linked rows too (Cascade)',
    'SET NULL': 'Empty the link (Set Null)',
    'SET DEFAULT': 'Reset the link to its default (Set Default)',
  },
  on_update: {
    'NO ACTION': 'Block the change (No Action)',
    RESTRICT: 'Block the change at once (Restrict)',
    CASCADE: 'Update linked rows too (Cascade)',
    'SET NULL': 'Empty the link (Set Null)',
    'SET DEFAULT': 'Reset the link to its default (Set Default)',
  },
};

export const CARDINALITY_HINTS: Record<string, string> = {
  '1:1': 'One to one',
  '1:N': 'One to many',
  'N:M': 'Many to many',
};

export interface RelationEnd { table: string; column?: string }

/**
 * Describes a relationship in sentences. `child` holds the foreign key (the edge source, the left side of a DBML Ref)
 * and `parent` is the table it points to (the edge target).
 */
export function describeRelationship(label: string, child: RelationEnd, parent: RelationEnd, onDelete: FkAction, onUpdate: FkAction): string[] {
  const link = child.column ? `${child.table}.${child.column}` : child.table;
  const shape = label === '1:1'
    ? `Each row in ${parent.table} has at most one row in ${child.table}.`
    : label === 'N:M'
      ? `Each row in ${parent.table} can link to many rows in ${child.table}, and each row in ${child.table} to many rows in ${parent.table}.`
      : `Each row in ${parent.table} can have many rows in ${child.table}.`;
  const whenDeleted: Record<FkAction, string> = {
    'NO ACTION': `A row in ${parent.table} that still has rows in ${child.table} cannot be deleted.`,
    RESTRICT: `A row in ${parent.table} that still has rows in ${child.table} cannot be deleted.`,
    CASCADE: `Deleting a row in ${parent.table} also deletes its rows in ${child.table}.`,
    'SET NULL': `Deleting a row in ${parent.table} empties ${link} in its rows in ${child.table}.`,
    'SET DEFAULT': `Deleting a row in ${parent.table} sets ${link} back to its default value.`,
  };
  const key = parent.column ? `${parent.table}.${parent.column}` : `the key of ${parent.table}`;
  const whenChanged: Record<FkAction, string> = {
    'NO ACTION': `Changes to ${key} are blocked while rows in ${child.table} use it.`,
    RESTRICT: `Changes to ${key} are blocked while rows in ${child.table} use it.`,
    CASCADE: `Changing ${key} also updates ${link}.`,
    'SET NULL': `Changing ${key} empties ${link}.`,
    'SET DEFAULT': `Changing ${key} sets ${link} back to its default value.`,
  };
  return [shape, whenDeleted[onDelete], whenChanged[onUpdate]];
}

/** DBML editor errors: what is wrong, then how to fix it. */
export const DBML_ERRORS = {
  unknownType: (type: string, table: string, column: string) =>
    `Unknown type "${type}" for ${table}.${column}. Use a type such as int, varchar or text, or add an Enum named ${type}.`,
  missingColumn: (column: string, table: string) =>
    `Table ${table} has no column "${column}". Check the spelling, or add the column to ${table}.`,
  missingTable: (table: string) =>
    `Table "${table}" does not exist. Check the spelling, or add a Table ${table} { ... } block.`,
  typeMismatch: (child: string, childType: string, parent: string, parentType: string) =>
    `${child} is ${childType} but ${parent} is ${parentType}. Linked columns need the same type, so change one of them.`,
  syntax: (message: string) =>
    `${message.trim().replace(/[.:]?$/, '.')} Check this spot for a missing bracket, quote or comma.`,
};
