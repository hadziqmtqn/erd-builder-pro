import React from 'react';
import type { Node } from '@xyflow/react';
import CodeMirror from '@uiw/react-codemirror';
import { sql as sqlLang } from '@codemirror/lang-sql';
import { codeEditorTheme } from '@/lib/codemirror-theme';
import { Check, Copy, Download } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Entity } from '@/types';
import { dbmlToERD, erdToDBML } from '@/lib/dbml-converter';
import { useDbmlCoreReady } from '@/lib/dbml-core';
import type { AllExportFormat } from '@/lib/sql-generator-all';
import { exportFormat, tableCode } from '@/lib/export-formats';
import { ExportFormatSelect } from '@/components/modals/ExportFormatSelect';
import { CodeView } from '@/components/modals/CodeView';
import { useWorkspace } from '@/providers/WorkspaceProvider';

type TableCodeMode = 'schema' | 'dbml';

interface TableCodePanelProps {
  entity: Entity;
  mode: TableCodeMode;
  onUpdateEntity: (entity: Entity) => void;
  /** DBML is shown to read and copy only; the full schema is edited in the DBML drawer (ERD-004). */
  dbmlReadOnly?: boolean;
}

export default function TableCodePanel({ entity, mode, onUpdateEntity, dbmlReadOnly = false }: TableCodePanelProps) {
  const { resolvedTheme } = useWorkspace();
  const [activeFormat, setActiveFormat] = React.useState<AllExportFormat>('mysql');
  const [copied, setCopied] = React.useState(false);
  const entityNode = React.useMemo<Node<Entity>>(() => ({
    id: entity.id,
    type: 'entity',
    position: { x: entity.x, y: entity.y },
    data: entity,
  }), [entity]);
  const generatedDbml = React.useMemo(() => erdToDBML([entityNode], []), [entityNode]);
  const [dbmlValue, setDbmlValue] = React.useState(generatedDbml);

  React.useEffect(() => setDbmlValue(generatedDbml), [entity.id, generatedDbml]);

  const currentCode = tableCode(activeFormat, entity);
  const { extension, language } = exportFormat(activeFormat);
  const isDbmlReady = useDbmlCoreReady();
  const dbmlValidation = React.useMemo(() => {
    if (!isDbmlReady) return { entity: null, error: 'Loading the DBML parser…' };
    if (!dbmlValue.trim()) return { entity: null, error: 'DBML cannot be empty.' };
    try {
      const parsed = dbmlToERD(dbmlValue);
      if (parsed.nodes.length !== 1) return { entity: null, error: 'DBML must contain exactly one Table block.' };
      const parsedEntity = parsed.nodes[0].data;
      if (parsedEntity.name !== entity.name) return { entity: null, error: `The table name must be exactly "${entity.name}".` };
      return { entity: parsedEntity, error: '' };
    } catch (error) {
      return { entity: null, error: error instanceof Error ? error.message : 'Invalid DBML.' };
    }
  }, [dbmlValue, entity, isDbmlReady]);

  const extensions = React.useMemo(() => [sqlLang()], []);

  const copyCode = async () => {
    await navigator.clipboard.writeText(mode === 'dbml' ? generatedDbml : currentCode);
    setCopied(true);
    window.setTimeout(() => setCopied(false), 2000);
  };

  const downloadCode = () => {
    const blob = new Blob([currentCode], { type: 'text/plain' });
    const url = URL.createObjectURL(blob);
    const anchor = document.createElement('a');
    anchor.href = url;
    anchor.download = `${entity.name.toLowerCase()}_${activeFormat}.${extension}`;
    anchor.click();
    URL.revokeObjectURL(url);
  };

  const applyDbml = () => {
    const parsedEntity = dbmlValidation.entity;
    if (!parsedEntity) return;
    const currentColumns = new Map(entity.columns.map(column => [column.name.toLowerCase(), column]));
    const remapColumnIds = (columnIds: string[] = []) => columnIds.map(id => {
      const parsedColumn = parsedEntity.columns.find(column => column.id === id);
      return parsedColumn ? currentColumns.get(parsedColumn.name.toLowerCase())?.id ?? id : id;
    });
    const updatedEntity: Entity = {
      ...entity,
      comment: parsedEntity.comment,
      columns: parsedEntity.columns.map((column, index) => ({
        ...column,
        id: currentColumns.get(column.name.toLowerCase())?.id ?? crypto.randomUUID(),
        _is_fk: currentColumns.get(column.name.toLowerCase())?._is_fk,
        sort_order: index,
      })),
      constraints: (parsedEntity.constraints || []).map(constraint => ({
        ...constraint,
        entity_id: entity.id,
        column_ids: remapColumnIds(constraint.column_ids),
      })),
      indexes: (parsedEntity.indexes || []).map(index => ({
        ...index,
        entity_id: entity.id,
        column_ids: remapColumnIds(index.column_ids),
      })),
    };
    onUpdateEntity(updatedEntity);
    setDbmlValue(erdToDBML([{
      id: updatedEntity.id,
      type: 'entity',
      position: { x: updatedEntity.x, y: updatedEntity.y },
      data: updatedEntity,
    }], []));
  };

  if (mode === 'dbml') {
    const hasChanges = dbmlValue !== generatedDbml;
    return (
      <div className="flex h-full min-h-0 flex-col">
        <div className="shrink-0 border-b border-border px-4 py-3">
          <p className="text-sm font-semibold">Table DBML</p>
          <p className="mt-1 text-xs text-muted-foreground">{dbmlReadOnly ? 'Read only. Edit the full schema from DBML in the toolbar.' : `Only the DBML for “${entity.name}” can be edited.`}</p>
        </div>
        <div className="min-h-0 flex-1 overflow-hidden bg-muted">
          <CodeMirror
            value={dbmlReadOnly ? generatedDbml : dbmlValue}
            onChange={setDbmlValue}
            editable={!dbmlReadOnly}
            readOnly={dbmlReadOnly}
            extensions={extensions}
            theme={codeEditorTheme(resolvedTheme)}
            height="100%"
            basicSetup={{ lineNumbers: true, foldGutter: false }}
            className="h-full text-[13px] text-foreground/90"
          />
        </div>
        {dbmlReadOnly ? (
          <div className="flex shrink-0 justify-end border-t border-border bg-muted/50 p-3">
            <Button variant="outline" onClick={copyCode}>
              {copied ? <Check className="mr-2 size-3.5 text-success" /> : <Copy className="mr-2 size-3.5" />}
              {copied ? 'Copied' : 'Copy'}
            </Button>
          </div>
        ) : <>
          <div className="min-h-8 px-4 py-2 text-xs text-destructive">{dbmlValidation.error}</div>
          <div className="flex shrink-0 justify-end gap-2 border-t border-border bg-muted/50 p-3">
            <Button variant="outline" onClick={() => setDbmlValue(generatedDbml)}>Reset</Button>
            <Button onClick={applyDbml} disabled={!!dbmlValidation.error || !hasChanges}>Apply DBML</Button>
          </div>
        </>}
      </div>
    );
  }

  return (
    <div className="flex h-full min-h-0 flex-col">
      <div className="shrink-0 border-b border-border px-4 py-3">
        <ExportFormatSelect<AllExportFormat> value={activeFormat} onChange={setActiveFormat} omit="dbml" />
      </div>
      <div className="min-h-0 flex-1 overflow-hidden bg-muted">
        <CodeView code={currentCode} language={language} theme={resolvedTheme} label="Code for this table" />
      </div>
      <div className="flex shrink-0 justify-end gap-2 border-t border-border bg-muted/50 p-3">
        <Button variant="outline" onClick={downloadCode}><Download className="mr-2 size-3.5" />Download</Button>
        <Button variant="outline" onClick={copyCode}>
          {copied ? <Check className="mr-2 size-3.5 text-success" /> : <Copy className="mr-2 size-3.5" />}
          {copied ? 'Copied' : 'Copy'}
        </Button>
      </div>
    </div>
  );
}
