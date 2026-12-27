import { expect } from 'vitest';
import { parseRepositorySchema } from '../../repository-schema';

const blueprint = (method: string, table: string, calls: string[]) =>
  `Schema::${method}('${table}', function (Blueprint $table) { ${calls.map(call => `$table->${call};`).join(' ')} });`;

export const create = (table: string, ...calls: string[]) => blueprint('create', table, calls);
export const alter = (table: string, ...calls: string[]) => blueprint('table', table, calls);

/** The path of the first, second or later migration of `migrate()`, as its warnings name it. */
export const file = (index: number) => `database/migrations/00${index}.php`;

/** Reads one migration per argument, as the Repository panel and `erdbpro schema check` do. An argument is the code of up() or a whole file. */
export function migrate(...migrations: string[]) {
  const { nodes, edges, dbml, warnings } = parseRepositorySchema('laravel', migrations.map((up, index) => ({
    path: file(index + 1),
    content: up.startsWith('<?php') ? up : `<?php return new class extends Migration { public function up(): void { ${up} } };`,
  })));
  const tables = Object.fromEntries(nodes.map(({ data }) => {
    const names = (ids: string[] = []) => ids.map(id => data.columns.find(column => column.id === id)?.name).join(', ');
    return [data.name, {
      columns: data.columns.map(column => column.name),
      key: data.columns.filter(column => column.is_pk).map(column => column.name),
      indexes: [
        ...data.columns.filter(column => column.is_unique).map(column => `unique column ${column.name}`),
        ...(data.indexes || []).map(index => `${index.is_unique ? 'unique' : 'index'} (${names(index.column_ids)})`),
      ],
    }];
  }));
  const types = Object.fromEntries(nodes.flatMap(({ data }) => data.columns.map(column => [`${data.name}.${column.name}`, [
    column.type,
    column.max_length && `(${column.max_length})`,
    column.numeric_precision && `(${column.numeric_precision},${column.numeric_scale})`,
    column.enum_values && ` ${column.enum_name} [${column.enum_values.replaceAll('"', '')}]`,
    column.is_nullable && ' null',
    column.default_value && ` = ${column.default_value}`,
    column.comment && ` // ${column.comment}`,
  ].filter(Boolean).join('')])));
  const references = [...dbml.matchAll(/^Ref: (.+)$/gm)].map(match => match[1].replaceAll('"', ''));
  expect(edges).toHaveLength(references.length);
  return {
    tables,
    /** `table.column` → its type with length or values, null, default and comment. */
    types,
    foreignKeys: references.map(reference => reference.replace(/ \[.*/, '')),
    /** The foreign keys with their delete and update rules. */
    references,
    warnings,
  };
}
