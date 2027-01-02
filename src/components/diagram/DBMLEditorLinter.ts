import { linter, type Diagnostic } from '@codemirror/lint';
import { Text } from '@codemirror/state';
import { COLUMN_TYPES } from '@/lib/utils';
import {
  buildDBMLTableDefinitions,
  findEnumNamingErrors,
  hideDefaultBackticks,
  normalizeDBMLTypeName,
  parseDBMLColumn,
  parseDBMLRef,
  parseDBMLTableName,
  readDBMLEnumNames,
} from '@/lib/dbml-utils';
import { blankDBMLChecks } from '@/lib/dbml-checks';
import { normalizeDBMLIndexSyntax, removeEmptyDBMLIndexes } from '@/lib/dbml-converter';
import { loadDbmlCore } from '@/lib/dbml-core';
import { hideDBMLLineBreaks, restoreDBMLLineBreaks } from '@/lib/dbml-line-breaks';
import { DBML_ERRORS } from '@/lib/erd-plain-labels';
import { canRelateTypes } from '@/lib/relation-types';
import { isStructurallyComplete } from './dbml-editor-utils';

const VALID_TYPES = new Set(COLUMN_TYPES.map(type => type.toUpperCase()));

export function createDBMLLinter() {
  return linter(async view => {
    // As `dbmlToERD` reads it. Every character keeps its place, so the positions fit the document.
    const text = hideDBMLLineBreaks(blankDBMLChecks(view.state.doc.toString()));
    const diagnostics: Diagnostic[] = [];
    const lines = text.split('\n');
    const doc = Text.of(lines);
    const enumNames = readDBMLEnumNames(lines);

    addTypeDiagnostics(lines, doc, enumNames, diagnostics);
    addRelationshipDiagnostics(lines, doc, enumNames, diagnostics);
    addEnumDiagnostics(text, lines, doc, diagnostics);
    // The parser counts lines as they are in the editor.
    await addParserDiagnostics(text, view.state.doc, diagnostics);

    return diagnostics;
  }, { delay: 500 });
}

function addTypeDiagnostics(
  lines: string[],
  doc: { line: (line: number) => { from: number } },
  enumNames: Set<string>,
  diagnostics: Diagnostic[],
) {
  let currentTable = '';
  let inTable = false;
  let metadataDepth = 0;

  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i];
    const trimmed = line.trim();
    const lineFrom = doc.line(i + 1).from;
    const tableName = parseDBMLTableName(line);

    if (tableName) {
      currentTable = tableName;
      inTable = true;
      metadataDepth = 0;
      continue;
    }
    if (inTable && /^(checks|indexes)\s*\{/i.test(trimmed)) {
      metadataDepth = 1;
      continue;
    }
    if (metadataDepth > 0) {
      if (trimmed === '}') metadataDepth -= 1;
      continue;
    }
    if (trimmed === '}' || trimmed.startsWith('}')) {
      inTable = false;
      currentTable = '';
      continue;
    }
    if (!inTable || !trimmed || trimmed.startsWith('//')) continue;

    const column = parseDBMLColumn(trimmed);
    if (!column) continue;
    const normalizedTypeName = normalizeDBMLTypeName(column.type);
    if (!normalizedTypeName || VALID_TYPES.has(normalizedTypeName.toUpperCase()) || enumNames.has(normalizedTypeName.toLowerCase())) continue;

    const typeStart = line.indexOf(column.type);
    diagnostics.push({
      from: lineFrom + typeStart,
      to: lineFrom + typeStart + column.type.length,
      severity: 'error',
      message: DBML_ERRORS.unknownType(column.type, currentTable, column.name),
    });
  }
}

function addRelationshipDiagnostics(
  lines: string[],
  doc: { line: (line: number) => { from: number } },
  enumNames: Set<string>,
  diagnostics: Diagnostic[],
) {
  const { tableDefs, lineTables } = buildDBMLTableDefinitions(lines);

  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i];
    const lineFrom = doc.line(i + 1).from;
    const ref = parseDBMLRef(line, lineTables[i]);
    if (!ref) continue;

    const { fkTable, fkCol, pkTable, pkCol } = ref;
    const fkCols = tableDefs.get(fkTable);
    if (!fkCols) continue;

    if (fkCol && !fkCols.has(fkCol)) {
      addDiagnostic(diagnostics, line, lineFrom, fkCol, DBML_ERRORS.missingColumn(fkCol, fkTable));
      continue;
    }

    const targetCols = tableDefs.get(pkTable);
    if (!targetCols) {
      addDiagnostic(diagnostics, line, lineFrom, pkTable, DBML_ERRORS.missingTable(pkTable));
      continue;
    }

    if (!targetCols.has(pkCol)) {
      addDiagnostic(diagnostics, line, lineFrom, pkCol, DBML_ERRORS.missingColumn(pkCol, pkTable));
      continue;
    }

    if (fkCol && fkCols.has(fkCol)) {
      const fkType = fkCols.get(fkCol);
      const pkType = targetCols.get(pkCol);
      if (fkType && pkType && !canRelateTypes(fkType, pkType, enumNames)) {
        addDiagnostic(diagnostics, line, lineFrom, fkCol, DBML_ERRORS.typeMismatch(`${fkTable}.${fkCol}`, fkType, `${pkTable}.${pkCol}`, pkType));
      }
    }
  }
}

function addEnumDiagnostics(
  text: string,
  lines: string[],
  doc: { line: (line: number) => { from: number } },
  diagnostics: Diagnostic[],
) {
  for (const error of findEnumNamingErrors(text)) {
    const line = lines[error.line - 1] || '';
    const lineFrom = doc.line(error.line).from;
    const index = line.indexOf(error.actual);
    const from = lineFrom + Math.max(0, index);
    diagnostics.push({
      from,
      to: from + error.actual.length,
      severity: 'warning',
      message: `Recommended enum name is "${error.expected}". Rename "${error.actual}" to avoid duplicate enum blocks; save is paused until fixed.`,
    });
  }
}

async function addParserDiagnostics(
  text: string,
  doc: Text,
  diagnostics: Diagnostic[],
) {
  if (!isStructurallyComplete(restoreDBMLLineBreaks(text))) return;

  const { Parser } = await loadDbmlCore();
  try {
    Parser.parse(restoreDBMLLineBreaks(hideDefaultBackticks(normalizeDBMLIndexSyntax(removeEmptyDBMLIndexes(text)))), 'dbml');
  } catch (error: any) {
    for (const diagnostic of error?.diags || []) {
      const line = diagnostic.location?.start?.line;
      const column = (diagnostic.location?.start?.column || 1) - 1;
      if (!line || line > doc.lines) continue;
      const lineFrom = doc.line(line).from;
      diagnostics.push({
        from: lineFrom + column,
        to: lineFrom + column + 1,
        severity: 'error',
        message: DBML_ERRORS.syntax(String(diagnostic.message || 'This DBML cannot be read')),
      });
    }
  }
}

function addDiagnostic(
  diagnostics: Diagnostic[],
  line: string,
  lineFrom: number,
  token: string,
  message: string,
) {
  const index = line.indexOf(token);
  if (index < 0) return;
  diagnostics.push({
    from: lineFrom + index,
    to: lineFrom + index + token.length,
    severity: 'error',
    message,
  });
}
