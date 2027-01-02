import { DBML_CLOSED_VALUE } from './dbml-text-units.js';

// The group is a block comment or a value. Behind it come a line comment, a value without a separator after it, and
// everything after a quote that is left open, so a long text is not searched again at every quote in it.
const VALUE_OR_COMMENT_RE = new RegExp(
  `(/\\*[\\s\\S]*?\\*/|${DBML_CLOSED_VALUE})|//.*|(['"\`])(?:(?!\\2)[^\\\\\\n]|\\\\(?!\\2))*\\2|(?:['"\`]|/\\*)([\\s\\S]*)`, 'g');
// Unicode sets this character aside for use inside a program, so it is in nobody's text.
const HIDDEN_LINE_BREAK = '\uFDD0';

/** Whether a quote has no closing quote, as while someone types. It can take in the blocks after it. */
export function hasOpenDBMLQuote(text: string): boolean {
  return [...text.matchAll(VALUE_OR_COMMENT_RE)].some(([, , , rest]) => rest !== undefined);
}

/**
 * Puts every value on one line: a comment, a check or a default can have line breaks. Code that reads DBML line by line
 * needs this, or it takes the second line of a comment for a column (BUG-146). One character stands for one line break, so
 * positions stay the same. The parser, the canvas and the editor get the text from `restoreDBMLLineBreaks`. Text with a
 * quote left open comes back as it is.
 */
export function hideDBMLLineBreaks(text: string): string {
  if (hasOpenDBMLQuote(text)) return text;
  return text.replace(VALUE_OR_COMMENT_RE, (match, closed?: string) => closed?.replaceAll('\n', HIDDEN_LINE_BREAK) ?? match);
}

export function restoreDBMLLineBreaks(text: string): string {
  return text.replaceAll(HIDDEN_LINE_BREAK, '\n');
}

/** The number that each line of hidden text has in the written text. */
export function writtenDBMLLineNumbers(lines: string[]): number[] {
  let next = 1;
  return lines.map(line => {
    const number = next;
    next += line.split(HIDDEN_LINE_BREAK).length;
    return number;
  });
}
