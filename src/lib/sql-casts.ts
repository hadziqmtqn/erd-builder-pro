import { tokenizeSql, tokensToText, type SqlToken } from './sql-lexer.js';

const BUILT_IN_TYPE = /^(text|varchar|character|char|bpchar|name|numeric|decimal|int(eger)?|int[248]|(big|small)int|real|double|float[48]?|money|bool(ean)?|date|time(tz)?|timestamp(tz)?|interval|jsonb?|uuid|bytea|bit|varbit|xml|inet|cidr|macaddr8?|ts(vector|query)|reg\w+|oid|point|box|line|lseg|path|polygon|circle|(int[48]|num|ts|tstz|date)(multi)?range)$/i;

/** `[…]` is one token, so the items of ARRAY['a'::kind] are read here. */
function insideBrackets(token: SqlToken): SqlToken {
  if (!token.raw.startsWith('[') || !token.raw.includes('::')) return token;
  return { ...token, raw: `[${tokensToText(withoutOwnTypeCasts(tokenizeSql(token.raw.slice(1, -1))))}]` };
}

/**
 * Drops casts to enums and other types of the schema: the export creates no types and writes such a column as VARCHAR.
 * A cast to a type of PostgreSQL itself stays.
 */
export function withoutOwnTypeCasts(tokens: SqlToken[]): SqlToken[] {
  const isSymbol = (at: number, symbol: string) => tokens[at]?.type === 'SYMBOL' && tokens[at].value === symbol;
  const kept: SqlToken[] = [];
  for (let at = 0; at < tokens.length; at += 1) {
    if (!isSymbol(at, ':') || !isSymbol(at + 1, ':')) {
      kept.push(insideBrackets(tokens[at]));
      continue;
    }
    let end = at + 2;
    while (isSymbol(end + 1, '.')) end += 2;
    const path = tokens.slice(at + 2, end + 1);
    const isBuiltIn = (path.length === 1 || /^pg_catalog$/i.test(path[0]?.value ?? '')) && BUILT_IN_TYPE.test(path[path.length - 1]?.value ?? '');
    if (isBuiltIn) {
      kept.push(...tokens.slice(at, end + 1));
    } else {
      while (tokens[end + 1]?.raw.startsWith('[')) end += 1;
    }
    at = end;
  }
  return kept;
}

/** MySQL allows a default on TEXT only as an expression, and shows it as (_utf8mb4'x'). Returns the plain literal inside, if that is all. */
export function wrappedLiteral(tokens: SqlToken[]): string | null {
  const text = /^\(\s*(?:_\w+\s*)?('(?:[^'\\]|\\.|'')*'|-?\d[\d.]*)\s*\)$/s.exec(tokensToText(tokens));
  return text ? text[1] : null;
}
