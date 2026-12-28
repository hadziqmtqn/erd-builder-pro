/** One setting of a MySQL SET statement. */
export type MySqlSetting = {
  text: string;
  /** In lowercase: `sql_mode`, `@old_sql_mode`, `names`. With its scope if that is not the session, and empty if unknown. */
  name: string;
  /** It goes back to a variable that the file has not set, so there is nothing to go back to. */
  unset: boolean;
};

/** What a file has set so far. A SQL mode is null where only the server knows it. */
export type MySqlSession = { sqlMode: string | null; variables: Map<string, string | null> };

const NAME = /^(?:@@(?:(\w+)\.)?|(\w+)\s+)?([a-z_]\w*)\s*:?=/i;
const VARIABLE = /^(@[\w$.]+)\s*:?=/;
const CHARACTER_SET = /^(?:names|character\s+set|charset)\s/i;
const MODES = /^(['"])([a-z_, ]*)\1$/i;
// The modes that change quotes or escapes, and the old names for groups of modes with ANSI_QUOTES.
const READING_MODES = /NO_BACKSLASH_ESCAPES|\b(?:ANSI_QUOTES|ANSI|DB2|MAXDB|MSSQL|ORACLE|POSTGRESQL)\b/i;

/** The SQL mode that a value stands for, or null. */
function modeOf(value: string, session: MySqlSession): string | null {
  const modes = MODES.exec(value)?.[2];
  if (modes !== undefined) return READING_MODES.test(modes) ? null : modes;
  if (/^@@(?:(?:session|local)\.)?sql_mode$/i.test(value)) return session.sqlMode;
  const fallback = /^ifnull\(\s*(@[\w$.]+)\s*,\s*((['"])[a-z_, ]*\3)\s*\)$/i.exec(value);
  const saved = session.variables.get((fallback?.[1] ?? value).toLowerCase());
  if (saved !== undefined) return saved;
  return fallback ? modeOf(fallback[2], session) : null;
}

function readSetting(text: string, code: string, session: MySqlSession) {
  const variable = VARIABLE.exec(code);
  const [assignment, atScope, wordScope, setting] = variable ?? NAME.exec(code) ?? [''];
  const scope = (atScope ?? wordScope ?? 'session').toLowerCase();
  const value = text.slice(assignment.length).trim();
  let name = '';
  if (variable) name = variable[1].toLowerCase();
  else if (assignment) name = `${/^(?:session|local)$/.test(scope) ? '' : `${scope}.`}${setting.toLowerCase()}`;
  else if (CHARACTER_SET.test(code)) name = 'names';
  return { text, name, unset: /^@[\w$.]+$/.test(value) && !session.variables.has(value.toLowerCase()), mode: modeOf(value, session) };
}

/** The settings of a SET statement without comments, whose masked text is `code`. Notes in `session` what they change. */
export function readSettings(text: string, code: string, session: MySqlSession): MySqlSetting[] {
  const settings: ReturnType<typeof readSetting>[] = [];
  let depth = 0;
  let from = 3;
  for (let at = from; at <= code.length; at += 1) {
    if (code[at] === '(') depth += 1;
    else if (code[at] === ')') depth -= 1;
    else if (at === code.length || (code[at] === ',' && depth === 0)) {
      settings.push(readSetting(text.slice(from, at).trim(), code.slice(from, at).trim(), session));
      from = at + 1;
    }
  }
  // MySQL works out every value of the statement before it changes a setting.
  for (const { name, unset, mode } of settings) {
    if (!name) session.sqlMode = null;
    else if (name === 'sql_mode' && !unset) session.sqlMode = mode;
    else if (name.startsWith('@')) session.variables.set(name, mode);
  }
  return settings;
}

// These decide which rows a file gives.
const RUN = /^(?:sql_mode|time_zone|foreign_key_checks|@.+)$/;
// These do not: the import sets the character set of each statement itself and commits it on its own, whatever the file says.
const LEFT_OUT = 'names|character_set_[a-z_]+|collation_[a-z_]+|autocommit|unique_checks|sql_notes|note_verbosity|sql_log_bin|global\\.gtid_purged';
const NOT_RUN = new RegExp(`^(?:${LEFT_OUT})$`);
const SAVES_NOT_RUN = new RegExp(`^@[\\w$.]+\\s*:?=\\s*@@(?:(?:session|local)\\.)?(?:${LEFT_OUT})$`, 'i');

/** The SET statement to run for the settings of an imported file, or '' for none. Any setting that is not listed is refused. */
export function settingsToRun(settings: MySqlSetting[]): string {
  if (!settings.length || !settings.every(({ name }) => RUN.test(name) || NOT_RUN.test(name))) throw new Error('Only table import SQL is supported');
  const run = settings.filter(({ name, text, unset }) => RUN.test(name) && !SAVES_NOT_RUN.test(text) && !unset);
  return run.length ? `SET ${run.map(({ text }) => text).join(', ')}` : '';
}
