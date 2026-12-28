import { isUtf8 } from "node:buffer";
import type { MySqlSetting } from "./mysql-settings.js";
import type { SqlStatement } from "./sql-reader.js";

/** The character set that MySQL has to read a statement in. */
export type MySqlCharset = "utf8mb4" | "latin1";

const NOT_ASCII = /[^\x00-\x7f]/;
// The value of these columns is a row of bytes, so MySQL stores a literal as it is. In the others it is text.
const BYTE_COLUMN = /^(?:(?:tiny|medium|long)?blob|(?:var)?binary|bit|(?:multi)?(?:point|linestring|polygon)|geometry|geom(?:etry)?collection)$/i;
const BINARY_MARK = /(?:^|\W)_binary\s*$/i;

/** The file has something in it that would arrive as something else. */
export const unreadableFile = (reason: string) =>
  new Error(`${reason}, so importing it would change your data. Nothing was imported. Export it again as UTF-8, and with --hex-blob if you use mysqldump.`);

const isReadable = (bytes: string) => !NOT_ASCII.test(bytes) || isUtf8(Buffer.from(bytes, "latin1"));

/** The statement without its comments, whose content does not matter. */
const withoutComments = ({ text, code }: SqlStatement) => text.replace(/[^\x00-\x7f]+/g, (part, at: number) => (code[at] === " " ? " ".repeat(part.length) : part));

function charsetValue({ name, text }: MySqlSetting, current: string, variables: Map<string, string>) {
  const value = name === "names"
    ? text.replace(/^(?:names|character\s+set|charset)\s+/i, "").replace(/\s+collate\s.*$/is, "")
    : text.slice(text.indexOf("=") + 1).trim();
  if (/^@@(?:(?:session|local)\.)?character_set_client$/i.test(value)) return current;
  if (value.startsWith("@")) return variables.get(value.toLowerCase()) ?? value;
  const charset = value.replace(/^(['"])(.*)\1$/s, "$2").toLowerCase();
  return /^(?:utf8|utf8mb3|default)$/.test(charset) ? "utf8mb4" : charset;
}

/** The character set that the file gives for each statement. A dump changes it in the middle: its CREATE TABLE is always UTF-8. */
export function fileCharsets(statements: SqlStatement[]): string[] {
  const variables = new Map<string, string>();
  let current = "utf8mb4";
  return statements.map(({ settings = [] }) => {
    const charset = current;
    // MySQL works out every value of the statement before it changes a setting.
    const values = settings.filter(({ unset }) => !unset).map(setting => ({ name: setting.name, value: charsetValue(setting, charset, variables) }));
    for (const { name, value } of values) {
      if (name === "names" || name === "character_set_client") current = value;
      else if (name.startsWith("@")) variables.set(name, value);
    }
    return charset;
  });
}

/**
 * Whether the text of a UTF-8 file can be sent as it is. With SET NAMES binary, that depends on its values.
 *
 * Throws for a file that names another character set. Either it is a latin1 dump whose text only looks like UTF-8, or
 * somebody has saved it as UTF-8 since. Nothing in the file tells which, and one of the two would get other letters.
 */
export function isPlainUtf8(statements: SqlStatement[]) {
  const charsets = fileCharsets(statements);
  const others = charsets.filter((charset, i) => charset !== "utf8mb4" && NOT_ASCII.test(withoutComments(statements[i])));
  const named = others.find(charset => charset !== "binary");
  if (named) {
    throw new Error(`The file sets the character set ${named}, but its text is UTF-8, so it is not clear which letters it means. Nothing was imported. `
      + `Export it again as UTF-8, or write utf8mb4 instead of ${named} in the file if its letters look right in a text editor.`);
  }
  return others.length === 0;
}

type Columns = { name: string; type: string }[];

/** The columns in a CREATE TABLE as mysqldump writes it, or null for another one. */
function createdColumns({ text, code }: SqlStatement): Columns | null {
  const columns: Columns = [];
  let depth = 0;
  let from = 0;
  for (const { 0: mark, index } of code.matchAll(/[(),]/g)) {
    if (mark === "(") {
      depth += 1;
      if (depth === 1) from = index + 1;
      continue;
    }
    if (mark === ")") depth -= 1;
    if (depth > (mark === ")" ? 0 : 1)) continue;
    const column = /^(\s*)(`~*`)\s+(\w+)/.exec(code.slice(from, index));
    if (column) columns.push({ name: text.substr(from + column[1].length, column[2].length), type: column[3] });
    else if (!/^\s*(?:primary|unique|key|index|fulltext|spatial|constraint|foreign|check)\b/i.test(code.slice(from, index))) return null;
    if (depth === 0) return columns;
    from = index + 1;
  }
  return null;
}

/** Remembers the columns of the tables that the file creates. */
function noteTable(statement: SqlStatement, tables: Map<string, Columns>) {
  if (!/^(?:create\s+table|alter|drop)\b/i.test(statement.code)) return;
  const [head, start, table] = /^(create\s+table\s+)(`~*`)\s*\(/i.exec(statement.code) ?? [];
  const columns = head ? createdColumns(statement) : null;
  if (columns) tables.set(statement.text.substr(start.length, table.length), columns);
  // It may give a table other columns, and CREATE TABLE IF NOT EXISTS may leave a table that has others.
  else tables.clear();
}

/** Finds the literals of an INSERT … VALUES and gives the type of their column, if it is known. */
function* insertedLiterals({ text, code }: SqlStatement, tables: Map<string, Columns>) {
  const [head, start, table, list] = /^(insert\s+into\s+)(`~*`)\s*(\([^()]*\)\s*)?values?\s*(?=\()/i.exec(code) ?? [];
  let columns = head ? tables.get(text.substr(start.length, table.length)) : undefined;
  if (columns && list) {
    const at = code.indexOf("(");
    const known = columns;
    columns = [...code.slice(at, at + list.length).matchAll(/`~*`/g)].map(({ 0: name, index }) =>
      known.find(column => column.name === text.substr(at + index, name.length)) ?? { name: "", type: "" });
  }
  let depth = 0;
  let position = 0;
  let rowEnd = head?.length ?? 0;
  for (const { 0: token, index } of code.matchAll(/'~*'|[(),]/g)) {
    if (index < rowEnd) {
      if (token.length > 1) yield { index, length: token.length, type: "" };
      continue;
    }
    if (token === "(") {
      // What follows the rows, such as ON DUPLICATE KEY UPDATE, is not in the order of the columns.
      if (depth === 0 && !/^[\s,]*$/.test(code.slice(rowEnd, index))) columns = undefined;
      if (depth === 0) position = 0;
      depth += 1;
    } else if (token === ")") {
      depth -= 1;
      if (depth === 0) rowEnd = index + 1;
    } else if (token === ",") {
      if (depth === 1) position += 1;
    } else yield { index, length: token.length, type: depth === 1 ? columns?.[position]?.type ?? "" : "" };
  }
}

/** Takes the literals that are not ASCII out of the statement. `isBytes` tells which of them MySQL stores as they are. */
function takeOutLiterals(statement: SqlStatement, bytes: string, tables: Map<string, Columns>) {
  const literals: { text: string; type: string; isBytes: boolean }[] = [];
  let rest = "";
  let from = 0;
  for (const { index, length, type } of insertedLiterals(statement, tables)) {
    const text = bytes.slice(index, index + length);
    if (!NOT_ASCII.test(text)) continue;
    const isBytes = BYTE_COLUMN.test(type) || BINARY_MARK.test(statement.code.slice(Math.max(0, index - 30), index));
    literals.push({ text, type, isBytes });
    rest += bytes.slice(from, index);
    from = index + length;
  }
  return { literals, rest: rest + bytes.slice(from) };
}

/** Whether MySQL gets what the file means when it reads the statement as UTF-8. */
function isExactInUtf8(statement: SqlStatement, tables: Map<string, Columns>) {
  const bytes = withoutComments(statement);
  if (isReadable(bytes)) return true;
  const { literals, rest } = takeOutLiterals(statement, bytes, tables);
  return literals.every(({ text, isBytes }) => isBytes || isReadable(text)) && isReadable(rest);
}

/** The same for a statement after SET NAMES binary. Nothing says in which character set its texts are, but JSON is always UTF-8. */
function isExactAfterNamesBinary(statement: SqlStatement, tables: Map<string, Columns>) {
  const bytes = withoutComments(statement);
  if (!NOT_ASCII.test(bytes)) return true;
  const { literals, rest } = takeOutLiterals(statement, bytes, tables);
  return literals.every(({ text, type, isBytes }) => isBytes || (/^json$/i.test(type) && isReadable(text))) && isReadable(rest);
}

/**
 * The character set to send each statement in. The text of the statements has one character for each byte of the file.
 * Throws when MySQL would store something else than the file has, or would read the statement in another way than readSql.
 */
export function sendCharsets(statements: SqlStatement[]): MySqlCharset[] {
  const tables = new Map<string, Columns>();
  return fileCharsets(statements).map((charset, i): MySqlCharset => {
    const statement = statements[i];
    noteTable(statement, tables);
    if (charset === "utf8mb4" || charset === "binary") {
      const isExact = charset === "binary" ? isExactAfterNamesBinary : isExactInUtf8;
      if (!isExact(statement, tables)) throw unreadableFile("The file has text or binary values that are not UTF-8");
      return "utf8mb4";
    }
    if (!NOT_ASCII.test(withoutComments(statement))) return "utf8mb4";
    // In latin1 every byte is a character, so the statement reads the same. Only A0 is a space there, which can start a comment.
    if (charset !== "latin1" || statement.code.includes("\xa0")) throw unreadableFile(`The file has text in the character set ${charset}`);
    return "latin1";
  });
}
