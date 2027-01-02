import { useMemo, useState } from 'react';
import JSZip from 'jszip';
import type { Edge, Node } from '@xyflow/react';
import { Copy, Download, Image, Loader2 } from 'lucide-react';
import { Dialog, DialogBody, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Button } from '@/components/ui/button';
import { useWorkspace } from '@/providers/WorkspaceContext';
import type { Entity } from '@/types';
import { copyText } from '@/lib/clipboard';
import { syncDBMLWithCanvas } from '@/lib/dbml-canvas-sync';
import { useDbmlCoreReady } from '@/lib/dbml-core';
import { downloadBlob } from '@/lib/download';
import { exportFileName, exportFormat, rememberedFormat, rememberFormat, type ExportFormat } from '@/lib/export-formats';
import { notify } from '@/lib/notify';
import { generateAllTablesCode, generateAllTablesFiles } from '@/lib/sql-generator-all';
import { CodeView } from './CodeView';
import { ExportFormatSelect } from './ExportFormatSelect';

interface ExportAllDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  nodes: Node<Entity>[];
  edges: Edge[];
  fileUid: string;
  fileName: string;
  /** The DBML text of the file, so its comments and groups are in the export too. */
  dbmlSource?: string | null;
  onDownloadImage: () => void;
}

const counted = (count: number, one: string) => `${count} ${one}${count === 1 ? '' : 's'}`;

/** The schema of an ERD as code. Mount it when it opens: it makes the code of the canvas it is given. */
export function ExportAllDialog({ open, onOpenChange, nodes, edges, fileUid, fileName, dbmlSource, onDownloadImage }: ExportAllDialogProps) {
  const { resolvedTheme } = useWorkspace();
  const [formatId, setFormatId] = useState<ExportFormat>(() => rememberedFormat(fileUid));
  const [isDownloading, setIsDownloading] = useState(false);
  const isDbmlReady = useDbmlCoreReady();
  const format = exportFormat(formatId);
  const isPreparing = formatId === 'dbml' && !isDbmlReady;
  const code = useMemo(() => {
    if (isPreparing) return '';
    return formatId === 'dbml' ? syncDBMLWithCanvas(dbmlSource ?? '', nodes, edges) : generateAllTablesCode(formatId, nodes, edges, fileName);
  }, [formatId, isPreparing, nodes, edges, fileName, dbmlSource]);
  const downloadAs = exportFileName(fileName, format);

  const choose = (next: ExportFormat) => { setFormatId(next); rememberFormat(fileUid, next); };
  const copy = async () => {
    if (await copyText(code)) notify.success('Code copied');
    else notify.error('The code was not copied', { description: 'Your browser did not allow it. Download the file instead.' });
  };
  const download = async () => {
    setIsDownloading(true);
    try {
      if (format.isSingleFile || formatId === 'dbml') downloadBlob(new Blob([code], { type: 'text/plain' }), downloadAs);
      else {
        const zip = new JSZip();
        generateAllTablesFiles(formatId, nodes, edges, fileName).forEach(file => zip.file(file.filename, file.content));
        downloadBlob(await zip.generateAsync({ type: 'blob' }), downloadAs);
      }
      notify.success(`${downloadAs} downloaded`);
    } catch (error) {
      console.warn('[Export]', error);
      notify.error(`${downloadAs} was not downloaded`, { description: 'Your file is safe.', action: { label: 'Try again', onClick: () => void download() } });
    } finally {
      setIsDownloading(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent size="3xl" className="md:h-160 max-md:h-dvh max-md:max-h-none max-md:max-w-none max-md:rounded-none" onDoubleClick={event => event.stopPropagation()}>
        <DialogHeader className="gap-1 bg-transparent px-6 pt-5 max-md:h-14 max-md:justify-center max-md:px-4 max-md:py-0">
          <DialogTitle className="truncate text-xl font-semibold max-md:text-base">Export<span className="max-md:sr-only"> {fileName}</span></DialogTitle>
          <DialogDescription className="max-md:sr-only">{counted(nodes.length, 'table')}, {counted(edges.length, 'relationship')}</DialogDescription>
        </DialogHeader>
        <div className="flex shrink-0 items-center gap-3 border-b px-6 py-3 max-md:px-3">
          <label htmlFor="export-format" className="text-sm font-medium max-md:sr-only">Format</label>
          <div className="w-60 min-w-0 max-md:w-full"><ExportFormatSelect id="export-format" value={formatId} onChange={choose} /></div>
        </div>
        <DialogBody className="overflow-hidden bg-muted/40 p-0" aria-busy={isPreparing}>
          {isPreparing
            ? <p role="status" className="flex h-full items-center justify-center gap-2.5 text-muted-foreground"><Loader2 aria-hidden="true" className="size-4 animate-spin" />Preparing DBML</p>
            : <CodeView code={code} language={format.language} theme={resolvedTheme} label={`${format.label} code`} />}
        </DialogBody>
        <DialogFooter className="items-center border-t-0 bg-transparent px-5 py-3.5 max-md:flex-row">
          <p className="mr-auto px-1 text-xs text-muted-foreground max-md:hidden">The format is remembered for this file.</p>
          <Button variant="secondary" aria-label="Download SVG" className="h-9.5 rounded-full px-4 max-md:size-11 max-md:p-0" onClick={onDownloadImage}><Image /><span className="max-md:hidden">Download SVG</span></Button>
          <Button variant="secondary" aria-label={`Download ${downloadAs}`} className="h-9.5 min-w-0 rounded-full px-4 max-md:size-11 max-md:p-0" disabled={isPreparing || isDownloading} onClick={() => void download()}>
            {isDownloading ? <Loader2 className="animate-spin" /> : <Download />}<span className="truncate max-md:hidden">{downloadAs}</span>
          </Button>
          <Button className="h-9.5 rounded-full px-4 max-md:h-11 max-md:flex-1" disabled={isPreparing} onClick={() => void copy()}><Copy />Copy code</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
