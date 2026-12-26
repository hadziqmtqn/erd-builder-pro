import { Entity, Column } from '../types';
import { Node, Edge } from '@xyflow/react';
import { COLUMN_TYPES } from './utils.js';
import { normalizeColumnDefault } from './column-metadata.js';
import { autoLayoutERD } from './autoLayoutERD.js';
import { alignErdHandles } from './erd-geometry.js';
import { SqlTokenStream, tokenizeSql } from './sql-lexer.js';
import {
  cleanIdentifier, parseColumn, parseComment, parseCreateIndex, parseDefault, parsePath, parseTableConstraint, parseTableName,
  type ParsedColumn, type ParsedSchema, type ParsedTable, type ParsedTableDetails,
} from './sql-clauses.js';
import { applyTableDetails, listRelations, type ParsedRelation } from './sql-metadata.js';

/**
 * Normalizes SQL data types to match the ERD tool's internal types.
 * Strips length information like VARCHAR(255) -> VARCHAR.
 * Handles multi-word types like BIGINT UNSIGNED.
 */
function normalizeType(typeStr: string): string {
    if (!typeStr) return 'VARCHAR';
    
    // Convert to upper case and remove length/parentheses: VARCHAR(255) -> VARCHAR
    let normalized = typeStr.split('(')[0].trim().toUpperCase();
    
    // Handle multi-word types (common in MySQL)
    // We only take the first word as the primary type but map accordingly
    if (normalized === 'INTERVAL') return 'INTERVAL'; // must be before INT prefix
    if (normalized.startsWith('BIGINT')) return 'BIGINT';
    if (normalized.startsWith('TINYINT')) return 'BOOLEAN'; // Common convention
    if (normalized.startsWith('SMALLINT')) return 'SMALLINT';
    if (normalized.startsWith('MEDIUMINT')) return 'MEDIUMINT';
    if (normalized.startsWith('INT')) return 'INT';
    if (normalized.startsWith('CHARACTER')) return normalized === 'CHARACTER' ? 'CHAR' : 'VARCHAR';
    if (normalized.startsWith('CHAR')) return 'CHAR';
    if (normalized.startsWith('VARBINARY')) return 'VARBINARY';
    if (normalized.startsWith('VARCHAR')) return 'VARCHAR';

    // Alias handling
if (normalized === 'SERIAL') return 'INT';
    if (normalized === 'BIGSERIAL') return 'BIGINT';
    if (normalized === 'SMALLSERIAL') return 'SMALLINT';
    if (normalized === 'INTEGER') return 'INT';
    if (normalized === 'DOUBLE PRECISION') return 'DOUBLE';
    if (normalized === 'BOOLEAN') return 'BOOLEAN';
    if (normalized === 'ULID') return 'ULID';
    if (normalized === 'DATETIME') return 'TIMESTAMP';
    if (normalized === 'YEAR') return 'INT';

    // Verify against COLUMN_TYPES, default to VARCHAR if unknown
    return COLUMN_TYPES.includes(normalized) ? normalized : 'VARCHAR';
}

// ─── STATEMENTS ───────────────────────────────────────────

function parseCreateTable(stream: SqlTokenStream): ParsedTable {
  stream.consumeWords('IF', 'NOT', 'EXISTS');
  const table: ParsedTable = { name: parseTableName(stream), columns: [], constraints: [], indexes: [], comment: null };

  if (stream.consumeSymbol('(')) {
    while (!stream.atStatementEnd() && !stream.consumeSymbol(')')) {
      if (!parseTableConstraint(stream, table)) {
        const column = parseColumn(stream, table);
        if (column) table.columns.push(column);
      }
      stream.skipItem();
      stream.consumeSymbol(',');
    }
  }

  // Table options, such as ENGINE=InnoDB COMMENT='…' in MySQL.
  while (!stream.atStatementEnd()) {
    if (stream.consumeWords('COMMENT')) table.comment = parseComment(stream);
    else if (stream.matchSymbol('(')) stream.readGroup();
    else stream.next();
  }
  return table;
}

/** Finds a column of a table, also when a later ALTER TABLE added it. */
function findColumn(schema: ParsedSchema, tableName: string, name?: string): ParsedColumn | undefined {
  return [...schema.tables.filter(table => table.name === tableName), ...schema.alterAddColumns.filter(item => item.tableName === tableName)]
    .flatMap(item => item.columns)
    .find(column => column.name === name);
}

function parseAlterTable(stream: SqlTokenStream, schema: ParsedSchema): void {
  stream.consumeWords('IF', 'EXISTS');
  stream.consumeWords('ONLY');
  const tableName = parseTableName(stream);
  if (!tableName) return;
  const table = schema.tables.find(item => item.name === tableName);

  do {
    if (stream.consumeWords('ADD')) {
      const details: ParsedTableDetails = { constraints: [], indexes: [] };
      if (!parseTableConstraint(stream, details)) {
        stream.consumeWords('COLUMN');
        stream.consumeWords('IF', 'NOT', 'EXISTS');
        const column = parseColumn(stream, details);
        const added = schema.alterAddColumns.find(item => item.tableName === tableName);
        if (column && added) added.columns.push(column);
        else if (column) schema.alterAddColumns.push({ tableName, columns: [column] });
      }
      for (const constraint of details.constraints) {
        if (constraint.type !== 'FOREIGN_KEY') table?.constraints.push(constraint);
        else schema.alterFks.push({
          sourceTable: tableName,
          sourceCols: constraint.columns,
          targetTable: constraint.refTable ?? '',
          targetCols: constraint.refColumns ?? [],
          name: constraint.name,
          onDelete: constraint.onDelete,
          onUpdate: constraint.onUpdate,
        });
      }
      table?.indexes.push(...details.indexes);
    } else if (stream.consumeWords('ALTER')) {
      stream.consumeWords('COLUMN');
      const column = findColumn(schema, tableName, parsePath(stream)[0]);
      if (column && stream.consumeWords('SET', 'DEFAULT')) column.default_value = parseDefault(stream);
      else if (column && stream.consumeWords('DROP', 'DEFAULT')) column.default_value = null;
    }
    stream.skipItem();
  } while (stream.consumeSymbol(','));
}

function parseCommentOn(stream: SqlTokenStream, schema: ParsedSchema): void {
  const isColumn = stream.consumeWords('COLUMN');
  if (!isColumn && !stream.consumeWords('TABLE')) return;
  const path = parsePath(stream);
  const columnName = isColumn ? path.pop() : undefined;
  const tableName = path.pop() ?? '';
  if (!stream.consumeWords('IS')) return;
  const comment = parseComment(stream);
  const target = isColumn ? findColumn(schema, tableName, columnName) : schema.tables.find(table => table.name === tableName);
  if (target) target.comment = comment ?? '';
}

export function parseSqlDdl(sql: string): ParsedSchema {
  const stream = new SqlTokenStream(tokenizeSql(sql));
  const schema: ParsedSchema = { tables: [], alterFks: [], alterAddColumns: [] };

  while (!stream.eof()) {
    if (stream.consumeWords('CREATE', 'TABLE')) {
      const table = parseCreateTable(stream);
      if (table.name) schema.tables.push(table);
    } else if (stream.consumeWords('ALTER', 'TABLE')) {
      parseAlterTable(stream, schema);
    } else if (stream.consumeWords('COMMENT', 'ON')) {
      parseCommentOn(stream, schema);
    } else if (stream.matchWord('CREATE') && (stream.matchWordAt(1, 'INDEX') || (stream.matchWordAt(1, 'UNIQUE') && stream.matchWordAt(2, 'INDEX')))) {
      stream.next();
      const isUnique = stream.consumeWords('UNIQUE');
      stream.next();
      const { tableName, index } = parseCreateIndex(stream, isUnique);
      if (index.columns.length > 0) schema.tables.find(item => item.name === tableName)?.indexes.push(index);
    } else {
      stream.skipStatement();
    }
  }
  return schema;
}

// ─── PUBLIC PARSER API ────────────────────────────────────

export function toColumn(col: ParsedColumn, isPk: boolean, sortOrder: number): Column {
  const isNullable = !isPk && col.is_nullable;
  // The ERD has no sequences, so the export could not create the one a serial column takes its default from. It has no
  // arrays either: the column gets the type of one item, which the default of a whole array does not fit.
  const isUnusable = col.is_array || /^nextval\s*\(/i.test(col.default_value ?? '');
  return {
    id: crypto.randomUUID(),
    name: col.name,
    type: normalizeType(col.type),
    is_pk: isPk,
    is_nullable: isNullable,
    default_value: isUnusable ? null : normalizeColumnDefault(col.default_value, isNullable),
    is_unique: col.is_unique,
    enum_values: col.enum_values || '',
    comment: col.comment || '',
    max_length: col.max_length,
    numeric_precision: col.numeric_precision,
    numeric_scale: col.numeric_scale,
    sort_order: sortOrder,
  };
}

export function parseSQLToERD(sql: string): { nodes: Node<Entity>[]; edges: Edge[] } {
  const nodes: Node<Entity>[] = [];
  const edges: Edge[] = [];

  const parsed = parseSqlDdl(sql);

  // 1. Create Nodes
  for (const table of parsed.tables) {
    const tableId = `node-${Math.random().toString(36).substring(2, 11)}`;
    const primaryKeys = new Set(table.constraints.filter(item => item.type === 'PRIMARY_KEY').flatMap(item => item.columns));

    // Prisma migrations often add columns and constraints in later migration files.
    // Apply parsed ALTER columns before resolving relationships across the full history.
    const isFirst = !nodes.some(node => node.data.name === table.name);
    const added = isFirst ? parsed.alterAddColumns.filter(item => item.tableName === table.name).flatMap(item => item.columns) : [];
    const columns = [...table.columns, ...added.filter((column, index) => (
      ![...table.columns, ...added.slice(0, index)].some(item => item.name === column.name)
    ))];

    const entity: Entity = {
      id: tableId,
      name: table.name,
      columns: columns.map((column, index) => toColumn(column, column.is_pk || primaryKeys.has(column.name), index)),
      color: '#6b7280',
      x: 0,
      y: 0,
    };
    applyTableDetails(entity, table);
    nodes.push({ id: tableId, type: 'entity', position: { x: 0, y: 0 }, data: entity });
  }

  // Helper to resolve relationships
  const processRel = ({ sourceTable, sourceColumn, targetTable, targetColumn, data }: ParsedRelation) => {
    const sNode = nodes.find(n => n.data.name === sourceTable);
    const tNode = nodes.find(n => n.data.name === targetTable);
    const sCol = sNode?.data.columns.find(c => c.name === sourceColumn);
    const tCol = tNode?.data.columns.find(c => c.name === targetColumn);
    if (!sNode || !tNode || !sCol || !tCol) return;

    // Mark source column as FK
    sCol._is_fk = true;

    if (edges.some(edge => edge.source === sNode.id && edge.target === tNode.id && edge.sourceHandle === `col-${sCol.id}-source` && edge.targetHandle === `col-${tCol.id}-target`)) return;
    edges.push({
      id: `e-${sNode.id}-${tNode.id}-${Math.random()}`,
      source: sNode.id,
      target: tNode.id,
      sourceHandle: `col-${sCol.id}-source`,
      targetHandle: `col-${tCol.id}-target`,
      label: '1:N',
      type: 'smoothstep',
      animated: false,
      data,
    });
  };

  // 2. Process the foreign keys of CREATE TABLE and ALTER TABLE
  listRelations(parsed).forEach(processRel);

  // Fallback for migration streams containing statements the stateful DDL parser skips.
  const identifierPattern = '(?:"[^"]+"|`[^`]+`|[A-Za-z_][A-Za-z0-9_$]*)';
  const fkPattern = new RegExp(`ALTER\\s+TABLE\\s+(${identifierPattern})\\s+ADD(?:\\s+CONSTRAINT\\s+${identifierPattern})?\\s+FOREIGN\\s+KEY\\s*\\(([^)]+)\\)\\s+REFERENCES\\s+(${identifierPattern})\\s*\\(([^)]+)\\)`, 'gi');
  let match: RegExpExecArray | null;
  while ((match = fkPattern.exec(sql))) {
    const sourceTable = cleanIdentifier(match[1]);
    const sourceColumns = match[2].split(',').map(cleanIdentifier).filter(Boolean);
    const targetTable = cleanIdentifier(match[3]);
    const targetColumns = match[4].split(',').map(cleanIdentifier).filter(Boolean);
    sourceColumns.forEach((sourceColumn, index) => processRel({
      sourceTable,
      sourceColumn,
      targetTable,
      targetColumn: targetColumns[index] || sourceColumn,
      data: { on_delete: null, on_update: null, constraint_name: null },
    }));
  }

  const laidOut = autoLayoutERD(nodes, edges);
  return { nodes: laidOut, edges: alignErdHandles(laidOut, edges) };
}
