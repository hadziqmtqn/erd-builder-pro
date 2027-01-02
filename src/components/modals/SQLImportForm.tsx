import React, { useMemo, useState, useRef } from 'react';
import { useWorkspace } from '@/providers/WorkspaceProvider';
import { Button } from "@/components/ui/button";
import { toast } from 'sonner';
import CodeMirror from '@uiw/react-codemirror';
import { sql as sqlLang } from '@codemirror/lang-sql';
import { codeEditorTheme } from '@/lib/codemirror-theme';
import { parseSQLToERD } from '@/lib/sqlParser';
import { importSQLTables, mergeSQLTables, type ErdCanvas } from '@/lib/sql-import-merge';
import { FileCode, Upload, AlertCircle, Loader2 } from 'lucide-react';
import { DraftType } from '@/types';
import { BroadcastMessageType } from '@/hooks/useBroadcastChannel';
import { SQLImportReview } from './SQLImportReview';

export interface SQLImportFormProps {
  nodes?: any[];
  edges?: any[];
  setNodes?: (nodes: any[]) => void;
  setEdges?: (edges: any[]) => void;
  activeDiagramId?: number | string | null;
  takeSnapshot?: (nodes: any[], edges: any[]) => void;
  saveDiagram?: (nodes: any[], edges: any[], viewport: any) => Promise<void | boolean>;
  triggerDebouncedSync?: () => void;
  broadcastMessage?: (type: BroadcastMessageType, draftType: DraftType, id: number | string) => void;
  setIsLocalSaving?: (loading: boolean) => void;
  viewportRef?: { current: any };
  lastLoadedDiagramIdRef?: { current: number | string | null };
  onComplete?: () => void;
}

export function SQLImportForm({
  nodes,
  edges,
  setNodes,
  setEdges,
  activeDiagramId,
  takeSnapshot,
  saveDiagram,
  triggerDebouncedSync,
  broadcastMessage,
  setIsLocalSaving,
  viewportRef,
  lastLoadedDiagramIdRef,
  onComplete,
}: SQLImportFormProps) {
  const [sql, setSql] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [isImporting, setIsImporting] = useState(false);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const { resolvedTheme } = useWorkspace();

  /** The parsed SQL while its changes to tables on the canvas are under review. */
  const [reviewed, setReviewed] = useState<ErdCanvas | null>(null);
  const canvas = useMemo<ErdCanvas>(() => ({ nodes: nodes ?? [], edges: edges ?? [] }), [nodes, edges]);
  const review = useMemo(() => reviewed && mergeSQLTables(canvas, reviewed), [canvas, reviewed]);

  const handleFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;

    if (!file.name.toLowerCase().endsWith('.sql')) {
      setError("Invalid file format. Please upload a .sql file.");
      return;
    }

    setError(null);
    const reader = new FileReader();
    reader.onload = (event) => {
      const content = event.target?.result as string;
      setSql(content);
      toast.success(`Successfully loaded ${file.name}`);
    };
    reader.readAsText(file);

    if (fileInputRef.current) {
      fileInputRef.current.value = '';
    }
  };

  const handleParse = () => {
    if (!sql.trim()) return;

    setIsImporting(true);
    setError(null);

    setTimeout(() => {
      try {
        const result = parseSQLToERD(sql);
        if (result.nodes.length === 0) {
          const hasAlter = /ALTER\s+TABLE\s+/i.test(sql);
          if (hasAlter) {
            toast.error("ALTER TABLE requires an existing table in the diagram. Only CREATE TABLE can create new tables.");
          } else {
            toast.error("No valid CREATE TABLE statements found.");
          }
          setIsImporting(false);
          return;
        }

        const imported = importSQLTables(canvas, result);
        if (imported.updated.length > 0) setReviewed(result);
        else applyImport(imported, 0, imported.added.length);
        setIsImporting(false);
      } catch (err) {
        console.error(err);
        setError("Failed to parse SQL. Check your syntax.");
        setIsImporting(false);
      }
    }, 100);
  };

  function applyImport(result: ErdCanvas, updatedCount: number, newCount: number) {
    if (nodes && edges && setNodes && setEdges && takeSnapshot) {
      takeSnapshot(nodes, edges);
      setNodes(result.nodes);
      setEdges(result.edges);

      if (activeDiagramId && saveDiagram && triggerDebouncedSync && broadcastMessage && setIsLocalSaving && viewportRef && lastLoadedDiagramIdRef) {
        lastLoadedDiagramIdRef.current = activeDiagramId;
        setIsLocalSaving(true);
        // The auto-save turns "Saving" off: a newer edit may be waiting by the time this save ends (BUG-181).
        saveDiagram(result.nodes, result.edges, viewportRef.current).then(() => {
          triggerDebouncedSync();
          broadcastMessage(BroadcastMessageType.DRAFT_UPDATED, DraftType.ERD, activeDiagramId);
        });
      }

      const parts: string[] = [];
      if (updatedCount > 0) parts.push(`${updatedCount} table(s) updated`);
      if (newCount > 0) parts.push(`${newCount} table(s) added`);
      toast.success(`Success! ${parts.join(', ')}.`);
    }

    setSql('');
    setError(null);
    setReviewed(null);
    onComplete?.();
  }

  return (
    <div className="space-y-4">
      <input
        aria-label="Choose a .sql file"
        type="file"
        ref={fileInputRef}
        className="hidden"
        accept=".sql"
        onChange={handleFileChange}
      />

      {review ? (
        <SQLImportReview
          updated={review.updated}
          added={review.added}
          onCancel={() => setReviewed(null)}
          onApply={() => applyImport(review, review.updated.length, review.added.length)}
        />
      ) : (
        <div className="space-y-4">
          <div className="flex flex-col gap-3">
            <div className="flex items-center justify-between">
              <label className="text-xs font-semibold text-muted-foreground uppercase tracking-wider">SQL Schema Editor</label>
              <Button
                variant="outline"
                size="sm"
                className="h-8 text-xs font-bold border-dashed border-primary/50 hover:border-primary hover:bg-primary/5"
                onClick={() => fileInputRef.current?.click()}
              >
                <Upload className="w-3 h-3 mr-2" />
                Upload .sql File
              </Button>
            </div>

            <CodeMirror
              value={sql}
              height="280px"
              theme={codeEditorTheme(resolvedTheme)}
              extensions={[sqlLang()]}
              placeholder="CREATE TABLE users (&#10;  id SERIAL PRIMARY KEY,&#10;  email VARCHAR(255) NOT NULL&#10;);"
              className="border border-border rounded-lg overflow-hidden text-xs"
              basicSetup={{
                lineNumbers: true,
                foldGutter: false,
                highlightActiveLine: false,
                bracketMatching: true,
                closeBrackets: true,
                indentOnInput: true,
              }}
              onChange={(value) => {
                setSql(value);
                if (error) setError(null);
              }}
            />

            {error && (
              <div className="flex items-center gap-2 p-2.5 rounded-lg bg-destructive/10 border border-destructive/20 text-destructive text-xs animate-in fade-in slide-in-from-top-1">
                <AlertCircle className="w-3.5 h-3.5" />
                {error}
              </div>
            )}
          </div>

          <p className="text-xs text-muted-foreground italic bg-muted/50 p-2 rounded-md border border-border">
            * Supports PostgreSQL and MySQL syntax. Ensure each statement ends with a semicolon (;).
          </p>

          <div className="flex justify-end gap-2">
            <Button
              onClick={handleParse}
              disabled={!sql.trim() || isImporting}
              className="font-bold min-w-30"
            >
              {isImporting ? (
                <>
                  <Loader2 className="w-4 h-4 mr-2 animate-spin" />
                  Parsing...
                </>
              ) : (
                <>
                  <FileCode className="w-4 h-4 mr-2" />
                  Import SQL
                </>
              )}
            </Button>
          </div>
        </div>
      )}
    </div>
  );
}
