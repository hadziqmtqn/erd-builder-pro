import { useMemo, useRef, useState } from 'react';
import { Copy, Download, MoreHorizontal, Scissors, Trash2 } from 'lucide-react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { ButtonGroup } from '@/components/ui/button-group';
import { Checkbox } from '@/components/ui/checkbox';
import { Input } from '@/components/ui/input';
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogBody,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '@/components/ui/alert-dialog';
import { Dialog, DialogBody, DialogContent, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { ContextMenuItem } from '@/components/ui/context-menu';
import { DestructiveConfirmationField } from './DestructiveConfirmationField';
import { exportRequest } from '@/lib/db-export-request';
import { csvCell, EXPORT_TIME_ZONE, foreignKeysSql, identityOverride, insertColumns, insertFrame, insertStatement, jsonRow, quoteName as q, type ForeignKeySql } from '@/lib/db-row-export';
import { quoteTableName, sqlExportFrame } from './data-viewer-utils';

type Props = {
  connectionId: number;
  dbType: string | null;
  table: any;
  tables: any[];
  exportTables?: any[];
  exportRows?: RowData[];
  exportSelectedRows?: RowData[];
  label?: string;
  mode?: 'menu' | 'button' | 'dropdown' | 'context-item';
  buttonClassName?: string;
  disabled?: boolean;
  readOnlyReason?: string | null;
  onDeleteTables: (tableNames: string[], options: { ignoreForeignKeys?: boolean; cascade?: boolean; confirmation?: string }) => Promise<any>;
  onMutateTables: (patch: Record<string, any>) => Promise<any>;
};

type ExportFormat = 'csv' | 'json' | 'sql';
type RowData = Record<string, any>;

const isMysql = (dbType: string | null) => dbType === 'mysql';
const isPg = (dbType: string | null) => dbType === 'postgresql';
const downloadName = (name: string) => name.replace(/[^A-Za-z0-9_.-]+/g, '_');
const EXPORT_PAGE_SIZE = 200;
const delimiterLabel = (value: string) => value === 'tab' ? 'Tab' : value === ';' ? 'Semicolon (;)' : 'Comma (,)';
const decimalLabel = (value: string) => value === ',' ? 'Comma decimal (,)' : 'Dot decimal (.)';

async function gzipBlob(blob: Blob) {
  const Compression = (window as any).CompressionStream;
  if (!Compression) throw new Error('Gzip is not supported in this browser');
  const stream = blob.stream().pipeThrough(new Compression('gzip'));
  return new Response(stream).blob();
}

function saveBlob(blob: Blob, filename: string) {
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  link.click();
  URL.revokeObjectURL(url);
}

export function DataViewerTableActions({ connectionId, dbType, table, tables, exportTables, exportRows, exportSelectedRows, label = 'Export', mode = 'menu', buttonClassName = 'h-8 px-2', disabled = false, readOnlyReason = null, onDeleteTables, onMutateTables }: Props) {
  const tableName = table.table_name;
  const columns = useMemo<string[]>(() => (table.columns || []).map((col: any) => String(col.name || '')).filter(Boolean), [table]);
  const [dialog, setDialog] = useState<null | 'export' | 'clone' | 'truncate' | 'delete'>(null);
  const [format, setFormat] = useState<ExportFormat>('csv');
  const [selectedColumns, setSelectedColumns] = useState<string[]>(columns);
  const [delimiter, setDelimiter] = useState(',');
  const [decimal, setDecimal] = useState('.');
  const [includeStructure, setIncludeStructure] = useState(true);
  const [includeContents, setIncludeContents] = useState(true);
  const [gzip, setGzip] = useState(false);
  const [cloneName, setCloneName] = useState(`${tableName}_copy`);
  const [cloneData, setCloneData] = useState(false);
  const [ignoreFk, setIgnoreFk] = useState(false);
  const [cascade, setCascade] = useState(false);
  const [busy, setBusy] = useState(false);
  const [confirmation, setConfirmation] = useState('');
  const [rowsOverride, setRowsOverride] = useState<RowData[] | null>(null);
  const targetTables = exportTables?.length ? exportTables : [table];
  const singleExport = targetTables.length === 1;
  const supportsTableMutation = !readOnlyReason && (isMysql(dbType) || isPg(dbType));

  const exportAbortRef = useRef<AbortController | null>(null);
  const [exportProgress, setExportProgress] = useState<string | null>(null);

  const request = (path: string, body: object, signal: AbortSignal, progress: string) =>
    exportRequest(`/api/catalogs/${connectionId}/${path}`, body, signal, seconds => setExportProgress(`${progress} (rate limited, retrying in ${seconds}s)`));

  // The SQL of a table, or what the server adds to it after the rows.
  const fetchTableSql = async (path: string, table: string, signal: AbortSignal) => {
    const res = await request(path, { table }, signal, table);
    const body = await res.json();
    if (!res.ok) throw new Error(body.error || 'Failed to fetch table SQL');
    return body;
  };

  // Reads one table page by page (stable PK order from the server) and hands each page to onPage, so rows are
  // turned into output text immediately instead of being collected for every table at once.
  const forEachPage = async (item: any, signal: AbortSignal, onPage: (cols: string[], rows: RowData[]) => void) => {
    const name = item.table_name;
    if (rowsOverride) {
      onPage((item.columns || []).map((col: any) => String(col.name || '')).filter(Boolean), rowsOverride);
      return;
    }
    let page = 1;
    let done = 0;
    let total = 0;
    while (true) {
      const res = await request('records', { table: name, page, pageSize: EXPORT_PAGE_SIZE, withTotal: page === 1, timeZone: format === 'sql' ? EXPORT_TIME_ZONE : undefined }, signal,
        `${name}: ${done.toLocaleString()} of ${total.toLocaleString()} rows`);
      const data = await res.json();
      if (!res.ok) throw new Error(`${name}: ${data.error || 'Failed to fetch records'} after ${done} rows`);
      if (page === 1) total = Number(data.total || 0);
      const rows: RowData[] = data.rows || [];
      onPage((data.columns || []).map(String), rows);
      done += rows.length;
      setExportProgress(`${name}: ${done.toLocaleString()} of ${total.toLocaleString()} rows`);
      if (rows.length < EXPORT_PAGE_SIZE || done >= total) return;
      page += 1;
    }
  };

  const exportTable = async (item: any, signal: AbortSignal, parts: string[], foreignKeys: ForeignKeySql[]) => {
    const name = item.table_name;
    const picked: string[] = singleExport ? selectedColumns : (item.columns || []).map((col: any) => String(col.name || '')).filter(Boolean);
    const csvDelimiter = delimiter === 'tab' ? '\t' : delimiter;
    if (format === 'sql' && includeStructure) {
      const body = await fetchTableSql('structure/sql', name, signal);
      parts.push(body.sql, '\n');
      foreignKeys.push(...(body.foreign_keys || []));
    }
    if (format === 'sql' && !includeContents) return;
    let wroteHeader = false;
    let rowCount = 0;
    // Rows from the records table were read in the time zone of the server, which only the server knows.
    const frame = insertFrame(dbType, rowsOverride ? null : EXPORT_TIME_ZONE);
    let written: string[] = [];
    await forEachPage(item, signal, (pageCols, rows) => {
      const cols = picked.length ? picked : pageCols;
      written = insertColumns(item, cols);
      const override = identityOverride(item, written);
      if (format === 'sql' && !written.length) return;
      if (format === 'csv' && !wroteHeader) { parts.push(cols.join(csvDelimiter)); wroteHeader = true; }
      for (const row of rows) {
        if (format === 'json') parts.push(rowCount ? ',\n' : '\n', jsonRow(cols, row, singleExport ? '  ' : '    '));
        else if (format === 'csv') parts.push('\n', cols.map(col => csvCell(row[col], csvDelimiter, decimal)).join(csvDelimiter));
        else parts.push(rowCount ? '' : frame.start, insertStatement(dbType, quoteTableName(dbType, item), written, row, override), '\n');
        rowCount += 1;
      }
    });
    if (format === 'sql' && rowCount) parts.push(frame.end);
    // Asked after the rows, so that a row added in the meantime counts too.
    if (format === 'sql' && includeStructure && isPg(dbType)) {
      const { sequences } = await fetchTableSql('structure/sequences', name, signal);
      for (const { column, sql } of sequences) if (written.includes(column)) parts.push(sql, '\n');
    }
    if (format === 'csv' && !wroteHeader) parts.push(picked.join(csvDelimiter));
    if (format === 'json') return rowCount;
  };

  const openExport = (rows?: RowData[]) => {
    setRowsOverride(rows ?? exportRows ?? null);
    setSelectedColumns(columns);
    setDialog('export');
  };

  const handleExport = async () => {
    const controller = new AbortController();
    exportAbortRef.current = controller;
    try {
      setBusy(true);
      setExportProgress('Starting export…');
      // Tables run one after another; the file is assembled from text parts, never from all rows held at once.
      const frame = format === 'sql' ? sqlExportFrame(dbType) : { start: '', end: '' };
      const parts: string[] = [frame.start];
      const foreignKeys: ForeignKeySql[] = [];
      const multiJson = format === 'json' && !singleExport;
      if (multiJson) parts.push('{');
      for (const [index, item] of targetTables.entries()) {
        if (format === 'json') {
          if (multiJson) parts.push(index ? ',\n  ' : '\n  ', JSON.stringify(item.table_name), ': ');
          parts.push('[');
          const rows = await exportTable(item, controller.signal, parts, foreignKeys);
          parts.push(rows ? `\n${multiJson ? '  ' : ''}]` : ']');
        } else {
          if (index) parts.push('\n\n');
          await exportTable(item, controller.signal, parts, foreignKeys);
        }
      }
      if (multiJson) parts.push(targetTables.length ? '\n}' : '}');
      // Chosen rows can point to rows of the same table that are not in the file.
      parts.push(foreignKeysSql(foreignKeys, rowsOverride && includeContents ? [] : targetTables.map(item => item.table_name), singleExport && includeContents ? selectedColumns : null), frame.end);
      const ext = format === 'sql' ? 'sql' : format;
      let blob = new Blob(parts, { type: format === 'json' ? 'application/json;charset=utf-8' : 'text/plain;charset=utf-8' });
      if (format === 'sql' && gzip) blob = await gzipBlob(blob);
      const filename = multiJson ? 'selected_tables.json' : `${downloadName(singleExport ? tableName : 'selected_tables')}.${ext}${format === 'sql' && gzip ? '.gz' : ''}`;
      saveBlob(blob, filename);
      toast.success(`Export saved to your browser Downloads folder: ${filename}`);
      setDialog(null);
    } catch (err: any) {
      if (err?.name === 'AbortError') toast.info('Export cancelled; no file was saved.');
      else toast.error(`${err.message || 'Export failed'}; no file was saved.`);
    } finally {
      if (exportAbortRef.current === controller) exportAbortRef.current = null;
      setExportProgress(null);
      setBusy(false);
    }
  };
  const cancelExport = () => {
    if (exportAbortRef.current) exportAbortRef.current.abort();
    else setDialog(null);
  };

  const actionOptions = (action: 'delete' | 'truncate') => (
    <div className="space-y-3">
      <div className="rounded-md border bg-muted/50 px-3 py-2 text-xs">
        <span className="text-muted-foreground">Table: </span>
        <span className="font-mono font-medium">{tableName}</span>
      </div>
      {isMysql(dbType) && (
        <label className="flex items-start gap-3 text-sm">
          <Checkbox className="mt-0.5" checked={ignoreFk} onCheckedChange={checked => { setIgnoreFk(checked); if (checked) setCascade(false); }} />
          <span><span className="block font-medium">Disable foreign key checks</span><span className="text-xs text-muted-foreground">Use only when related tables block this {action}.</span></span>
        </label>
      )}
      {isPg(dbType) && (
        <label className="flex items-start gap-3 text-sm">
          <Checkbox className="mt-0.5" checked={cascade} onCheckedChange={checked => setCascade(checked)} />
          <span><span className="block font-medium">Cascade dependent tables</span><span className="text-xs text-muted-foreground">Include tables connected by foreign keys.</span></span>
        </label>
      )}
    </div>
  );

  const handleClone = async () => {
    const name = cloneName.trim();
    if (!name || tables.some(item => item.table_name === name)) return toast.error('Table name already exists');
    try {
      setBusy(true);
      await onMutateTables({ cloneTable: { source: tableName, target: name, withData: cloneData } });
      toast.success('Table cloned');
      setDialog(null);
    } catch (err: any) {
      toast.error(err.message || 'Clone failed');
    } finally {
      setBusy(false);
    }
  };

  const handleTableAction = async (action: 'truncate' | 'delete') => {
    try {
      setBusy(true);
      const options = { ignoreForeignKeys: isMysql(dbType) ? ignoreFk : false, cascade: isPg(dbType) ? cascade : false, confirmation };
      action === 'delete'
        ? await onDeleteTables([tableName], options)
            : await onMutateTables({ truncateTables: [tableName], ...options });
      toast.success(action === 'delete' ? 'Table deleted' : 'Table truncated');
      setDialog(null);
    } catch (err: any) {
      toast.error(err.message || `${action} failed`);
    } finally {
      setBusy(false);
    }
  };

  const trigger = mode === 'button' ? (
        <Button type="button" variant="outline" size="sm" className={buttonClassName} disabled={disabled || targetTables.length === 0} onClick={e => { e.stopPropagation(); openExport(); }}>
          <Download className="mr-1 h-3.5 w-3.5" />
          {label}
        </Button>
      ) : mode === 'dropdown' ? (
        <DropdownMenu>
          <DropdownMenuTrigger render={<Button type="button" variant="outline" size="sm" className={buttonClassName} disabled={disabled || targetTables.length === 0} />}>
            <Download className="mr-1 h-3.5 w-3.5" />
            {label}
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end" className="w-40">
            <DropdownMenuItem onClick={() => openExport()}>Export All</DropdownMenuItem>
            <DropdownMenuItem disabled={!exportSelectedRows?.length} onClick={() => openExport(exportSelectedRows)}>Export Selected</DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      ) : mode === 'context-item' ? (
        <ContextMenuItem onClick={() => openExport()}><Download className="h-3.5 w-3.5" />Export</ContextMenuItem>
      ) : (
    <span onClick={e => e.stopPropagation()}>
        <DropdownMenu>
          <DropdownMenuTrigger aria-label="Table actions" render={<Button type="button" variant="ghost" size="icon-sm" className="size-7 opacity-70 hover:opacity-100" />}>
            <MoreHorizontal className="h-3.5 w-3.5" />
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end" className="w-36">
            <DropdownMenuItem onClick={() => openExport()}><Download className="h-3.5 w-3.5" />Export</DropdownMenuItem>
            <DropdownMenuItem disabled={!supportsTableMutation} title={readOnlyReason ?? undefined} onClick={() => { setCloneName(`${tableName}_copy`); setDialog('clone'); }}><Copy className="h-3.5 w-3.5" />Clone</DropdownMenuItem>
            <DropdownMenuItem disabled={!supportsTableMutation} title={readOnlyReason ?? undefined} onClick={() => setDialog('truncate')}><Scissors className="h-3.5 w-3.5" />Truncate</DropdownMenuItem>
            <DropdownMenuSeparator />
            <DropdownMenuItem disabled={!supportsTableMutation} title={readOnlyReason ?? undefined} variant="destructive" onClick={() => setDialog('delete')}><Trash2 className="h-3.5 w-3.5" />Delete</DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
    </span>
      );

  return (
    <>
      {trigger}

      <Dialog open={dialog === 'export'} onOpenChange={open => { if (!open) { exportAbortRef.current?.abort(); setDialog(null); } }}>
        <DialogContent size="lg">
          <DialogHeader><DialogTitle>{singleExport ? `Export ${tableName}` : `Export ${targetTables.length} tables`}</DialogTitle></DialogHeader>
          <DialogBody className="space-y-4">
            <div className="rounded-md border bg-muted/50 px-3 py-2 text-xs text-muted-foreground">
              File will be saved by the browser, usually in Downloads.
            </div>
            <ButtonGroup>
              {(['csv', 'json', 'sql'] as const).map(item => (
                <Button key={item} type="button" variant={format === item ? 'default' : 'outline'} size="sm" className="h-7 px-3 text-xs uppercase" onClick={() => setFormat(item)}>
                  {item}
                </Button>
              ))}
            </ButtonGroup>
            {singleExport && (
              <div className="space-y-2">
                <p className="text-xs text-muted-foreground">
                  Select the columns to include. {selectedColumns.length} of {columns.length} columns selected.
                </p>
                <div className="grid max-h-36 grid-cols-2 gap-2 overflow-y-auto rounded-md border p-2">
                  {columns.map(col => <label key={col} className="flex items-center gap-2 text-xs"><Checkbox checked={selectedColumns.includes(col)} onCheckedChange={checked => setSelectedColumns(prev => checked ? [...prev, col] : prev.filter(item => item !== col))} />{col}</label>)}
                </div>
              </div>
            )}
            {format === 'csv' && (
              <div className="grid grid-cols-2 gap-3">
                <label className="space-y-1.5 text-xs font-medium">
                  Field delimiter
                  <Select value={delimiter} onValueChange={value => setDelimiter(value || ',')}>
                    <SelectTrigger><SelectValue>{delimiterLabel(delimiter)}</SelectValue></SelectTrigger>
                    <SelectContent><SelectItem value=",">Comma (,)</SelectItem><SelectItem value=";">Semicolon (;)</SelectItem><SelectItem value="tab">Tab</SelectItem></SelectContent>
                  </Select>
                </label>
                <label className="space-y-1.5 text-xs font-medium">
                  Decimal format
                  <Select value={decimal} onValueChange={value => setDecimal(value || '.')}>
                    <SelectTrigger><SelectValue>{decimalLabel(decimal)}</SelectValue></SelectTrigger>
                    <SelectContent><SelectItem value=".">Dot decimal (.)</SelectItem><SelectItem value=",">Comma decimal (,)</SelectItem></SelectContent>
                  </Select>
                </label>
              </div>
            )}
            {format === 'sql' && (
              <div className="space-y-2">
                <label className="flex items-center gap-2 text-sm"><Checkbox checked={includeStructure} onCheckedChange={checked => setIncludeStructure(checked)} />Include table structure</label>
                <label className="flex items-center gap-2 text-sm"><Checkbox checked={includeContents} onCheckedChange={checked => setIncludeContents(checked)} />Include table contents</label>
                <label className="flex items-center gap-2 text-sm"><Checkbox checked={gzip} onCheckedChange={checked => setGzip(checked)} />Compress Gzip</label>
              </div>
            )}
          </DialogBody>
          <DialogFooter>
            {exportProgress && <span role="status" aria-live="polite" className="mr-auto self-center text-xs text-muted-foreground">{exportProgress}</span>}
            <Button variant="outline" onClick={cancelExport}>{busy ? 'Stop export' : 'Cancel'}</Button>
            <Button onClick={handleExport} disabled={busy || (singleExport && selectedColumns.length === 0)}>{busy ? 'Exporting…' : 'Export'}</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog open={dialog === 'clone'} onOpenChange={open => !open && setDialog(null)}>
        <DialogContent size="sm"><DialogHeader><DialogTitle>Clone table</DialogTitle></DialogHeader><DialogBody className="space-y-3"><Input aria-label="Name of the new table" value={cloneName} onChange={e => setCloneName(e.target.value)} /><label className="flex items-center gap-2 text-sm"><Checkbox checked={cloneData} onCheckedChange={checked => setCloneData(checked)} />Copy records</label></DialogBody><DialogFooter><Button variant="outline" onClick={() => setDialog(null)}>Cancel</Button><Button onClick={handleClone} disabled={busy}>Clone</Button></DialogFooter></DialogContent>
      </Dialog>

      {(['truncate', 'delete'] as const).map(action => (
        <AlertDialog key={action} open={dialog === action} onOpenChange={open => !open && setDialog(null)}>
          <AlertDialogContent size="sm"><AlertDialogHeader><AlertDialogTitle>{action === 'delete' ? 'Delete table' : 'Truncate table'}</AlertDialogTitle></AlertDialogHeader><AlertDialogBody className="space-y-3">{actionOptions(action)}<DestructiveConfirmationField expected={tableName} value={confirmation} onChange={setConfirmation} /></AlertDialogBody><AlertDialogFooter><AlertDialogCancel>Cancel</AlertDialogCancel><AlertDialogAction className="bg-destructive hover:bg-destructive/90" disabled={busy || confirmation !== tableName} onClick={() => handleTableAction(action)}>{action === 'delete' ? 'Delete' : 'Truncate'}</AlertDialogAction></AlertDialogFooter></AlertDialogContent>
        </AlertDialog>
      ))}
    </>
  );
}
