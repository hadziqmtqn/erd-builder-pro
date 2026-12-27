/**
 * Reads the PHP code of a migration as text: its calls, closures and plain values. The code is never run, so a value
 * that only running it can tell has no text here.
 */

/** A call of a method, with its name in lower case and as it is written, and the code of each argument. */
export type Call = { name: string; written: string; args: string[] };
export type Range = { start: number; end: number };

const TEXT = /'[^'\\]*(?:\\[\s\S][^'\\]*)*'|"[^"\\]*(?:\\[\s\S][^"\\]*)*"/.source;
const isText = (code: string) => code[0] === "'" || code[0] === '"';

/** Every match of `pattern` from `from` on that is not inside a quoted text. */
export function* findInCode(code: string, pattern: RegExp, from = 0): Generator<RegExpExecArray> {
  const matcher = new RegExp(`${TEXT}|${pattern.source}`, `g${pattern.flags}`);
  matcher.lastIndex = from;
  for (let match = matcher.exec(code); match; match = matcher.exec(code)) if (!isText(match[0])) yield match;
}

/** The code without comments: a call in one does nothing, and an apostrophe there opens no text. A heredoc becomes a variable. */
export function withoutComments(code: string): string {
  const heredoc = /<<<[ \t]*(['"]?)(\w+)\1[^\n]*\n(?:[\s\S]*?\n)?[ \t]*\2\b/.source;
  const comment = /\/\/[^\n]*|#(?!\[)[^\n]*|\/\*[\s\S]*?\*\//.source;
  return code.replace(new RegExp(`${TEXT}|${heredoc}|${comment}`, 'g'), match => isText(match) ? match : match.startsWith('<<<') ? '$heredoc' : ' ');
}

/** The place of the bracket that closes the one at `open`, or -1. */
export function closingBracket(code: string, open: number): number {
  let depth = 0;
  for (const { 0: bracket, index } of findInCode(code, /[([{}\])]/, open)) {
    depth += '([{'.includes(bracket) ? 1 : -1;
    if (depth === 0) return index;
  }
  return -1;
}

/** The parts of the code between the delimiters that are not inside brackets. */
export function splitRanges(code: string, delimiter: ',' | '.'): Range[] {
  const ranges: Range[] = [];
  let start = 0;
  let depth = 0;
  for (const { 0: token, index } of findInCode(code, /[([{}\]),.]/)) {
    if ('([{'.includes(token)) depth += 1;
    else if (')]}'.includes(token)) depth -= 1;
    else if (token === delimiter && depth === 0) {
      ranges.push({ start, end: index });
      start = index + 1;
    }
  }
  return [...ranges, { start, end: code.length }];
}

export function split(code: string, delimiter: ',' | '.'): string[] {
  return splitRanges(code, delimiter).map(({ start, end }) => code.slice(start, end).trim()).filter(Boolean);
}

/** The calls that follow each other from `start` on, such as `->string('name')->nullable()`, and the place behind them. */
export function readCalls(code: string, start: number): { calls: Call[]; end: number } {
  const calls: Call[] = [];
  const next = /\s*(?:\??->|::)\s*(\w+)\s*(?=\()/y;
  let end = start;
  for (;;) {
    next.lastIndex = end;
    const match = next.exec(code);
    const open = next.lastIndex;
    const close = match ? closingBracket(code, open) : -1;
    if (!match || close < 0) return { calls, end };
    calls.push({ name: match[1].toLowerCase(), written: match[1], args: split(code.slice(open + 1, close), ',') });
    end = close + 1;
  }
}

const NOT_A_CALL = /^(?:function|fn|use|if|elseif|while|for|foreach|switch|match|catch|return|isset|empty|unset|count|is_\w+|\\?Schema::\w+)$/i;

/** The functions that get the variable itself, such as `NestedSet::columns` in `NestedSet::columns($table)`. */
export function functionsWith(code: string, variable: string): string[] {
  if (!new RegExp(`\\${variable}\\s*[,)]`).test(code)) return [];
  return [...findInCode(code, /[$\\]?\b[\w\\]+(?:(?:\??->|::)\w+)*\s*(?=\()/)].flatMap(({ 0: name, index }) => {
    const open = index + name.length;
    const isPassed = !NOT_A_CALL.test(name.trim()) && split(code.slice(open + 1, closingBracket(code, open)), ',').includes(variable);
    return isPassed ? [name.trim()] : [];
  });
}

/** The calls on a variable, one list for each place where it is used, also in an if, a loop or a nested closure. */
export function chainsOf(code: string, variable: string): Call[][] {
  const chains: Call[][] = [];
  let done = 0;
  for (const { index } of findInCode(code, new RegExp(`\\${variable}\\b(?=\\s*\\??->)`))) {
    if (index < done) continue;
    const { calls, end } = readCalls(code, index + variable.length);
    if (calls.length) chains.push(calls);
    done = end;
  }
  return chains;
}

/** The branches of each `if` with an `else`, and of each `match`. Running the code takes only one of them. */
export function branchesOf(code: string): Range[][] {
  const at = (pattern: RegExp, place: number) => {
    pattern.lastIndex = place;
    return pattern.exec(code);
  };
  /** The block that starts at `place`, without its braces. */
  const blockAt = (place: number): Range | null => {
    const brace = at(/\s*\{/y, place);
    if (!brace) return null;
    const start = place + brace[0].length;
    const end = closingBracket(code, start - 1);
    return end < 0 ? null : { start, end };
  };
  const groups: Range[][] = [];
  for (const { 0: { length }, 1: keyword, index } of findInCode(code, /\b(if|match)\s*(?=\()/i)) {
    let block = blockAt(closingBracket(code, index + length) + 1);
    if (block && keyword.toLowerCase() === 'match') {
      const { start: first, end: last } = block;
      groups.push(splitRanges(code.slice(first, last), ',').map(({ start, end }) => ({ start: first + start, end: first + end })));
      continue;
    }
    const branches: Range[] = [];
    while (block) {
      branches.push(block);
      const next = at(/\s*else\s*(if\s*(?=\())?/iy, block.end + 1);
      const place = next ? next.index + next[0].length : 0;
      block = next && blockAt(next[1] ? closingBracket(code, place) + 1 : place);
    }
    if (branches.length > 1) groups.push(branches);
  }
  return groups;
}

export type Method = { parameters: string[]; code: string };

/** The methods of a class by their name in lower case. */
export function readMethods(code: string): Map<string, Method> {
  const methods = new Map<string, Method>();
  for (const { 0: { length }, 1: name, index } of findInCode(code, /\bfunction\s+(\w+)\s*(?=\()/i)) {
    const close = closingBracket(code, index + length);
    const head = /[^{;]*\{/y;
    head.lastIndex = close + 1;
    if (close < 0 || !head.test(code)) continue;
    const end = closingBracket(code, head.lastIndex - 1);
    if (end >= 0) methods.set(name.toLowerCase(), { parameters: code.slice(index + length, close).match(/\$\w+/g) ?? [], code: code.slice(head.lastIndex, end) });
  }
  return methods;
}

/** The code of a method that is called with `args`, with the own methods of the class written out where it calls them. */
export function writeOut(methods: Map<string, Method>, name: string, args: string[] = [], callers: string[] = []): string {
  const { parameters, code: own } = methods.get(name)!;
  const given = parameters.map((parameter, index) => {
    const value = argument({ args }, index, parameter.slice(1));
    // A closure in the method can have a parameter of the same name, which is something else.
    const isHidden = new RegExp(`\\b(?:function|fn)\\s*\\([^)]*\\${parameter}\\b`).test(own) && !/^\$\w+$/.test(value);
    return isHidden ? '' : value;
  });
  const replace = (code: string, pattern: RegExp, write: (match: RegExpExecArray) => { text: string; end: number } | null) => {
    let result = '';
    let done = 0;
    for (const match of findInCode(code, pattern)) {
      const part = match.index < done ? null : write(match);
      if (!part) continue;
      result += code.slice(done, match.index) + part.text;
      done = part.end;
    }
    return result + code.slice(done);
  };
  const code = replace(own, /\$\w+/, ({ 0: variable, index }) => {
    const text = given[parameters.indexOf(variable)];
    return text ? { text, end: index + variable.length } : null;
  });
  return replace(code, /(?:\$this->|self::|static::)(\w+)\s*(?=\()/, ({ 0: { length }, 1: written, index }) => {
    const helper = written.toLowerCase();
    const end = closingBracket(code, index + length);
    const values = split(code.slice(index + length + 1, end), ',');
    if (!methods.has(helper) || helper === name || callers.includes(helper) || end < 0 || values[0] === '...') return null;
    const text = writeOut(methods, helper, values, [...callers, name]).trim();
    return { text: text.replace(/^return\b\s*([\s\S]*);$/, '$1'), end: end + 1 };
  });
}

const LABEL = /^(\w+)\s*:(?!:)\s*/;

/** The code of an argument by its place, or by one of its names when the call names its arguments. '' when it is not given. */
export function argument({ args }: Pick<Call, 'args'>, place: number, ...names: string[]): string {
  const nameOf = (arg: string) => LABEL.exec(arg)?.[1];
  const named = args.find(arg => names.includes(nameOf(arg) ?? ''));
  if (named) return named.replace(LABEL, '');
  const value = args[place] ?? '';
  return nameOf(value) ? '' : value;
}

/** The first parameter, or '' without one, and the code of a closure or arrow function. */
export type Closure = { variable: string; code: string };

/** Reads an argument that is a closure. */
export function readClosure(arg: string): Closure | null {
  const closure = arg.replace(LABEL, '');
  const head = /^(?:static\s+)?(function|fn)\s*\([^)$]*(\$\w+)?[^)]*\)/i.exec(closure);
  if (!head) return null;
  const [{ length }, keyword, variable = ''] = head;
  if (keyword.toLowerCase() === 'fn') return { variable, code: closure.slice(closure.indexOf('=>', length) + 2) };
  const open = closure.indexOf('{', length);
  return { variable, code: closure.slice(open + 1, closingBracket(closure, open)) };
}

const ESCAPED: Record<string, string> = { n: '\n', r: '\r', t: '\t' };

/** The text of quoted strings, joined with dots or on their own. Null when it depends on a variable or a call. */
export function readText(code: string): string | null {
  const parts = split(code, '.').map(part => {
    if (!new RegExp(`^(?:${TEXT})$`).test(part)) return null;
    const text = part.slice(1, -1);
    if (part[0] === "'") return text.replace(/\\(['\\])/g, '$1');
    // A variable, or an escape that stands for a character code.
    if (!/^(?:[^\\$]|\\[^0-7xuefv]|\$(?![A-Za-z_{]))*$/.test(text)) return null;
    return text.replace(/\\([nrt$"\\])/g, (_escape, character) => ESCAPED[character] ?? character);
  });
  return parts.length && parts.every(part => part !== null) ? parts.join('') : null;
}

const LIST = /^(?:\[|array\s*\()([\s\S]*)[\])]$/i;
export const isList = (code: string) => LIST.test(code);

/** The code of each item of a list, or of the one value that is not a list. */
export function readItems(code: string): string[] {
  const list = LIST.exec(code);
  return list ? split(list[1], ',') : [code];
}

/** A name that only running the migration can tell. The call that needs it is skipped. */
export class DynamicName extends Error {}

export function readName(code: string): string {
  const name = readText(code);
  if (!name) throw new DynamicName();
  return name;
}

export const readNames = (code: string) => readItems(code).map(readName);
