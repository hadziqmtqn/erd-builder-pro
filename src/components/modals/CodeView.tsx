import { useMemo } from 'react';
import CodeMirror from '@uiw/react-codemirror';
import { sql } from '@codemirror/lang-sql';
import { php } from '@codemirror/lang-php';
import { javascript } from '@codemirror/lang-javascript';
import { go } from '@codemirror/lang-go';
import { codeEditorTheme } from '@/lib/codemirror-theme';
import type { CodeLanguage } from '@/lib/export-formats';

const LANGUAGE: Record<CodeLanguage, () => ReturnType<typeof sql>> = { sql: () => sql(), php: () => php(), go: () => go(), typescript: () => javascript({ typescript: true }) };
const SETUP = { lineNumbers: true, foldGutter: false, highlightActiveLine: false, highlightActiveLineGutter: false, bracketMatching: false, closeBrackets: false, indentOnInput: false };

/** Code to read and copy, with line numbers. It fills its container. */
export function CodeView({ code, language, theme, label }: { code: string; language: CodeLanguage; theme: 'light' | 'dark'; label: string }) {
  const extensions = useMemo(() => [LANGUAGE[language]()], [language]);
  return <CodeMirror value={code} extensions={extensions} theme={codeEditorTheme(theme)} readOnly height="100%" basicSetup={SETUP} aria-label={label} className="h-full text-[13px] text-foreground/90" />;
}
