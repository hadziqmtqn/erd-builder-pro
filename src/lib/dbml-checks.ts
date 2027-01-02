import { hasOpenDBMLQuote } from './dbml-line-breaks.js';
import { DBML_TOKEN_RE, tableNameIn } from './dbml-text-units.js';

interface DBMLCheck {
  name: string | null;
  expression: string;
}

/** A `Checks` block in the text, from its keyword to its closing brace and the comments behind that. */
interface ChecksBlock {
  /** The table's name in lower case. */
  table: string;
  from: number;
  to: number;
  checks: DBMLCheck[];
}

const isComment = (token: string) => /^\/[/*]/.test(token);

function nameIn(settings: string): string | null {
  const match = settings.match(/name\s*:\s*(?:'((?:\\'|[^'])*)'|"((?:\\"|[^"])*)")/i);
  return match ? (match[1] ?? match[2]).replace(/\\(['"])/g, '$1') : null;
}

/** Reads the checks on one line, or gives null when the line holds something else, such as a comment behind a check. */
function readLine(tokens: string[]): DBMLCheck[] | null {
  const checks: DBMLCheck[] = [];
  let settings: string | null = null;
  for (const token of tokens) {
    if (settings !== null) {
      if (token === ']') {
        checks[checks.length - 1].name ??= nameIn(settings);
        settings = null;
      } else settings += token;
    } else if (token === '[' && checks.length) {
      settings = '';
    } else if (/^`[\s\S]+`$/.test(token)) {
      checks.push({ name: null, expression: token.slice(1, -1).replace(/\\`/g, '`') });
    } else if (token.trim() && !(isComment(token) && !checks.length)) {
      return null;
    }
  }
  return settings === null ? checks : null;
}

/**
 * Finds the `Checks` blocks of all tables, however their braces and comments are placed. A line in a block that holds no
 * check is skipped. When that line also has the closing brace, as in `Checks { id > 0 }`, the block is left out.
 */
function findChecks(text: string): ChecksBlock[] {
  const blocks: ChecksBlock[] = [];
  let depth = 0;
  let table = '';
  // The last line with code outside a `Checks` block. The brace can be on a line of its own below it.
  let code = '';
  let from = 0;
  let isNewLine = true;
  let block: ChecksBlock | null = null;
  let line: string[] = [];
  let closed: ChecksBlock | null = null;
  let hasOpenQuote: boolean | undefined;

  for (const { 0: token, index } of text.matchAll(DBML_TOKEN_RE)) {
    const to = index + token.length;
    // A name without its closing quote takes in the tables after it. The parser reports it, so they are not lost.
    if (block && /^['"][\s\S]*\n/.test(token) && (hasOpenQuote ??= hasOpenDBMLQuote(text))) break;
    if (block && token !== '\n' && token !== '}') {
      line.push(token);
    } else if (block) {
      const checks = readLine(line);
      line = [];
      block.checks.push(...(checks ?? []));
      if (token === '\n') continue;
      closed = checks && { ...block, to };
      if (closed) blocks.push(closed);
      block = null;
      depth -= 1;
      code = '';
    } else if (isComment(token)) {
      if (closed) closed.to = to;
    } else if (token === '\n') {
      closed = null;
      isNewLine = true;
    } else if (token === '{' || token === '}') {
      depth = Math.max(0, depth + (token === '{' ? 1 : -1));
      if (token === '{' && depth === 1) table = tableNameIn(code);
      if (token === '{' && depth === 2 && table && /^\s*checks\s*$/i.test(code)) block = { table, from, to, checks: [] };
      closed = null;
      code = '';
    } else if (token.trim()) {
      if (isNewLine || !code) {
        code = '';
        from = index;
      }
      isNewLine = false;
      closed = null;
      code += token;
    }
  }
  return blocks;
}

/**
 * Replaces the `Checks` blocks, which the parser does not know, with spaces. Their lines stay, so an error after them keeps
 * its position. A block that `readDBMLChecks` cannot read is left for the parser to report.
 */
export function blankDBMLChecks(text: string): string {
  const parts: string[] = [];
  let end = 0;
  for (const { from, to } of findChecks(text)) {
    parts.push(text.slice(end, from), text.slice(from, to).replace(/[^\r\n]/g, ' '));
    end = to;
  }
  return parts.join('') + text.slice(end);
}

/** The checks in the `Checks` blocks, by the name of their table in lower case. */
export function readDBMLChecks(text: string): Map<string, DBMLCheck[]> {
  const checks = new Map<string, DBMLCheck[]>();
  for (const block of findChecks(text)) {
    const known = checks.get(block.table);
    if (known) known.push(...block.checks);
    else checks.set(block.table, block.checks);
  }
  return checks;
}
