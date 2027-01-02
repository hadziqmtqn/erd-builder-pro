import { postgresqlTableKey } from "../../lib/db-connectors/postgresql.js";
import type { ColumnSchema, TableSchema } from "../../lib/db-connectors/types.js";
import { quoteIdentifier, tableSqlFor } from "./record-helpers.js";

/** A sequence that gives a column its values. The numbers are text, because a bigint does not fit in a JavaScript number. */
export interface ColumnSequence {
  column: string;
  schema: string;
  name: string;
  is_identity: boolean;
  /** PostgreSQL deletes the sequence together with the column. */
  is_owned: boolean;
  /** The default of another column uses it too. */
  is_shared: boolean;
  /** The login may read the last value. */
  is_readable: boolean;
  type: string;
  start: string;
  increment: string;
  min: string;
  max: string;
  cache: string;
  cycle: boolean;
}

/** A foreign key as its own statement. `ref_table` is the `table_name` of the parent, `ref_columns` are the columns it points to. */
export interface ForeignKeySql { ref_table: string; ref_columns: string[]; sql: string }

const SERIAL_TYPES: Record<string, string> = { smallint: "smallserial", integer: "serial", bigint: "bigserial" };
const LARGEST: Record<string, string> = { smallint: "32767", integer: "2147483647", bigint: "9223372036854775807" };
/** A default that is the next number of a sequence and nothing else. */
const NEXT_NUMBER = /^nextval\('(?:[^']|'')+'::regclass\)$/;

const quote = (name: string) => quoteIdentifier("postgresql", name);
const sequenceName = (sequence: ColumnSequence) => `${quote(sequence.schema)}.${quote(sequence.name)}`;
const isAscending = (sequence: ColumnSequence) => !sequence.increment.startsWith("-");
const isNextNumber = (column: ColumnSchema | undefined, sequence: ColumnSequence) =>
  sequence.is_identity || NEXT_NUMBER.test(column?.default_sql ?? "");

// pg_sequence came with PostgreSQL 10. The function before it refuses a login that may not use the sequence.
const OPTIONS = `SELECT format_type(seqtypid, NULL) AS type, seqstart AS start, seqincrement AS increment, seqmin AS min, seqmax AS max, seqcache AS cache, seqcycle AS cycle
  FROM pg_sequence WHERE seqrelid = s.oid`;
const OPTIONS_BEFORE_10 = `SELECT 'bigint'::text AS type, start_value AS start, increment, minimum_value AS min, maximum_value AS max, 1 AS cache, cycle_option AS cycle
  FROM pg_sequence_parameters(CASE WHEN has_sequence_privilege(s.oid, 'USAGE, SELECT, UPDATE') THEN s.oid END)`;

// Since PostgreSQL 17, a partition has the identity column of its parent but no sequence. In a file it is a table of its
// own, so it gets the options of the parent's sequence under the name that a new table gives it, or a short one when
// that name has more than 63 bytes.
const OF_PARTITION = `UNION
      SELECT part.attnum, dep.objid, true, true
      FROM pg_attribute part
      JOIN pg_attribute root ON root.attrelid = pg_partition_root(part.attrelid) AND root.attname = part.attname
      JOIN pg_depend dep ON dep.classid = 'pg_class'::regclass AND dep.refclassid = 'pg_class'::regclass AND dep.refobjid = root.attrelid AND dep.refobjsubid = root.attnum AND dep.deptype = 'i'
      WHERE part.attrelid = $1::regclass AND part.attrelid <> root.attrelid AND part.attidentity <> ''`;

/** The sequences behind the identity columns and the defaults of a table. */
export async function readSequences(client: any, table: TableSchema): Promise<ColumnSequence[]> {
  const { rows: [server] } = await client.query("SHOW server_version_num");
  const version = Number(server.server_version_num);
  const { rows } = await client.query(`
    WITH used AS (
      SELECT d.adnum AS attnum, dep.refobjid AS oid, false AS is_identity, false AS of_partition
      FROM pg_attrdef d JOIN pg_depend dep ON dep.classid = 'pg_attrdef'::regclass AND dep.objid = d.oid AND dep.refclassid = 'pg_class'::regclass
      WHERE d.adrelid = $1::regclass
      UNION
      SELECT dep.refobjsubid, dep.objid, true, false
      FROM pg_depend dep
      WHERE dep.classid = 'pg_class'::regclass AND dep.refclassid = 'pg_class'::regclass AND dep.refobjid = $1::regclass AND dep.deptype = 'i'
      ${version < 170000 ? "" : OF_PARTITION}
    )
    SELECT a.attname AS column, CASE WHEN of_partition THEN $2 ELSE n.nspname END AS schema,
      CASE WHEN NOT of_partition THEN s.relname WHEN octet_length($3 || a.attname) > 58 THEN 'identity_seq_' || a.attrelid ELSE $3 || '_' || a.attname || '_seq' END AS name, used.is_identity,
      EXISTS (
        SELECT 1 FROM pg_depend own WHERE own.classid = 'pg_class'::regclass AND own.objid = s.oid
          AND own.refclassid = 'pg_class'::regclass AND own.refobjid = a.attrelid AND own.refobjsubid = a.attnum AND own.deptype = 'a'
      ) AS is_owned,
      (SELECT count(*) > 1 FROM pg_depend other WHERE other.refclassid = 'pg_class'::regclass AND other.refobjid = s.oid AND other.classid = 'pg_attrdef'::regclass) AS is_shared,
      NOT of_partition AND has_schema_privilege(n.oid, 'USAGE') AND has_sequence_privilege(s.oid, 'SELECT') AS is_readable,
      COALESCE(o.type, 'bigint') AS type, COALESCE(o.start, 1)::text AS start, COALESCE(o.increment, 1)::text AS increment,
      COALESCE(o.min, 1)::text AS min, COALESCE(o.max, ${LARGEST.bigint})::text AS max, COALESCE(o.cache, 1)::text AS cache, COALESCE(o.cycle, false) AS cycle
    FROM used
    JOIN pg_class s ON s.oid = used.oid AND s.relkind = 'S'
    JOIN pg_namespace n ON n.oid = s.relnamespace
    JOIN pg_attribute a ON a.attrelid = $1::regclass AND a.attnum = used.attnum
    LEFT JOIN LATERAL (${version < 100000 ? OPTIONS_BEFORE_10 : OPTIONS}) o ON true
    ORDER BY a.attnum, s.relname`, [tableSqlFor("postgresql", table), table.table_schema ?? "public", table.base_name ?? table.table_name]);
  return rows;
}

/** The options that a new sequence of this type would not have by itself. */
function sequenceOptions(sequence: ColumnSequence) {
  const largest = LARGEST[sequence.type];
  const [min, max] = isAscending(sequence) ? ["1", largest] : [`-${BigInt(largest) + 1n}`, "-1"];
  return [
    sequence.increment !== "1" && `INCREMENT BY ${sequence.increment}`,
    sequence.min !== min && `MINVALUE ${sequence.min}`,
    sequence.max !== max && `MAXVALUE ${sequence.max}`,
    sequence.start !== (isAscending(sequence) ? sequence.min : sequence.max) && `START WITH ${sequence.start}`,
    sequence.cache !== "1" && `CACHE ${sequence.cache}`,
    sequence.cycle && "CYCLE",
  ].filter(Boolean) as string[];
}

/**
 * How CREATE TABLE gets the sequences of its columns. SERIAL and IDENTITY make one of their own, with a name from the
 * table and the column. Every sequence keeps its name, because the SQL after the rows sets it by that name. One that
 * SERIAL would make differently is created before the table.
 */
export function sequenceSql(table: TableSchema, sequences: ColumnSequence[]) {
  const columns = new Map<string, { type?: string; value: string }>();
  const before: string[] = [];
  const after: string[] = [];
  for (const sequence of sequences) {
    const column = table.columns.find(item => item.name === sequence.column);
    if (!column) continue;
    const options = sequenceOptions(sequence);
    const hasOwnName = sequence.schema === table.table_schema && sequence.name === `${table.base_name ?? table.table_name}_${column.name}_seq`;
    if (sequence.is_identity) {
      const changes = [...(hasOwnName ? [] : [`SEQUENCE NAME ${sequenceName(sequence)}`]), ...options];
      if (changes.length) columns.set(column.name, { value: ` ${column.generated_sql} (${changes.join(" ")})` });
      continue;
    }
    const serial = SERIAL_TYPES[column.full_type ?? ""];
    // Before PostgreSQL 10, and in a database that was copied from it, every sequence is a bigint.
    const isSerial = serial && sequence.is_owned && !sequence.is_shared && !column.is_nullable && isNextNumber(column, sequence)
      && hasOwnName && !options.length && (sequence.type === column.full_type || sequence.type === "bigint");
    if (isSerial) {
      columns.set(column.name, { type: serial, value: "" });
      continue;
    }
    const type = sequence.type === "bigint" ? [] : [`AS ${sequence.type}`];
    before.push(`${[`CREATE SEQUENCE ${sequence.is_shared ? "IF NOT EXISTS " : ""}${sequenceName(sequence)}`, ...type, ...options].join(" ")};`);
    if (sequence.is_owned) after.push(`ALTER SEQUENCE ${sequenceName(sequence)} OWNED BY ${tableSqlFor("postgresql", table)}.${quote(column.name)};`);
  }
  return { columns, before, after };
}

/**
 * The statements that make the sequences go on after the rows of the table, because an INSERT with an id does not move
 * them. Each has its column: a file without the values of that column got new ones from the sequence itself.
 */
export async function readSequenceValues(client: any, table: TableSchema): Promise<{ column: string; sql: string }[]> {
  const values: { column: string; sql: string }[] = [];
  for (const sequence of await readSequences(client, table)) {
    const column = table.columns.find(item => item.name === sequence.column);
    const last = isAscending(sequence) ? "max" : "min";
    const used: string[] = [];
    // The sequence can be behind, or hidden from this login. An id that the sequence never gives does not count, nor does
    // the last one that it or the column can hold, because there is none after it.
    const largest = isNextNumber(column, sequence) ? LARGEST[column?.full_type ?? ""] : undefined;
    if (sequence.is_readable) {
      // A bigint sequence can go on after the last id of its column. The new one of SERIAL cannot be set to such a number.
      const value = !largest ? "last_value" : isAscending(sequence) ? `LEAST(last_value, ${largest})` : `GREATEST(last_value, -${largest} - 1)`;
      used.push(`SELECT ${value} AS value FROM ${sequenceName(sequence)} WHERE is_called`);
    }
    if (largest) {
      const id = quote(sequence.column);
      const range = isAscending(sequence)
        ? `${id} >= ${sequence.min} AND ${id} < ${sequence.max} AND ${id} < ${largest}`
        : `${id} <= ${sequence.max} AND ${id} > ${sequence.min} AND ${id} >= -${largest}`;
      used.push(`SELECT ${last}(${id}) AS value FROM ${tableSqlFor("postgresql", table)} WHERE ${range}`);
    }
    if (!used.length) continue;
    const { rows: [{ value }] } = await client.query(`SELECT ${last}(value)::text AS value FROM (${used.join(" UNION ALL ")}) AS used`);
    // In the way that pg_dump writes it, which Import SQL accepts.
    if (value !== null) values.push({ column: sequence.column, sql: `SELECT pg_catalog.setval('${sequenceName(sequence).replace(/'/g, "''")}', ${value}, true);` });
  }
  return values;
}

/**
 * The foreign keys of a table, each as its own statement: a file adds them after all tables and rows, because they can
 * point to a later table or to each other. Not from the schema, which leaves out the ones to a table that the login cannot read.
 */
export async function readForeignKeys(client: any, table: TableSchema): Promise<ForeignKeySql[]> {
  await client.query("BEGIN");
  try {
    // With an empty path, PostgreSQL writes the schema of every table.
    await client.query("SET LOCAL search_path = ''");
    const { rows } = await client.query(`
      SELECT fk.conname AS name, pg_get_constraintdef(fk.oid) AS rule, ns.nspname AS ref_schema, parent.relname AS ref_name,
        (SELECT json_agg(a.attname) FROM pg_attribute a WHERE a.attrelid = fk.confrelid AND a.attnum = ANY (fk.confkey)) AS ref_columns
      FROM pg_constraint fk JOIN pg_class parent ON parent.oid = fk.confrelid JOIN pg_namespace ns ON ns.oid = parent.relnamespace
      WHERE fk.contype = 'f' AND fk.conrelid = $1::regclass
        -- A key to a partitioned table has a hidden copy for each partition of that table, owned by the key itself.
        AND NOT EXISTS (
          SELECT 1 FROM pg_depend part
          WHERE part.classid = 'pg_constraint'::regclass AND part.objid = fk.oid AND part.refclassid = 'pg_constraint'::regclass AND part.deptype = 'i'
        )
      ORDER BY fk.conname`, [tableSqlFor("postgresql", table)]);
    return rows.map((row: any) => ({
      ref_table: postgresqlTableKey(row.ref_schema, row.ref_name),
      ref_columns: row.ref_columns,
      sql: `ALTER TABLE ${tableSqlFor("postgresql", table)} ADD CONSTRAINT ${quote(row.name)} ${row.rule};`,
    }));
  } finally {
    await client.query("ROLLBACK");
  }
}
