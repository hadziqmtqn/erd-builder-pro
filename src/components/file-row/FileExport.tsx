import { lazy, Suspense, useState } from 'react';
import { Copy, Download, FileText, FileType, Printer } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from '@/components/ui/dropdown-menu';
import { useSettledERDCanvas } from '@/contexts/ERDCanvasContext';
import { useWorkspace } from '@/providers/WorkspaceContext';
import { NoteExportDialog, type NoteExportFormat } from '@/components/modals/NoteExportDialog';
import { requestDrawingExport } from '@/lib/drawing-export';
import { cn } from '@/lib/utils';
import type { OpenFile } from '@/hooks/useOpenFile';

const ExportAllDialog = lazy(() => import('@/components/modals/ExportAllDialog').then(module => ({ default: module.ExportAllDialog })));

const LOOK = 'pointer-events-auto h-9.5 gap-1.5 rounded-full px-4 text-[13px] shadow-pane [&_svg]:size-4 pointer-coarse:h-12.5 pointer-coarse:text-[15px]';
type Trigger = Omit<React.ComponentProps<typeof Button>, 'className'> & { className?: string };

/** The result of the work: the only filled button of the row, alone at its end. What it opens depends on the kind of file. */
export function FileExport({ file, className }: { file: OpenFile; className?: string }) {
  // A file that could not be loaded has nothing to export.
  if (file.failure) return null;
  const props: Trigger = { type: 'button', disabled: file.isLoading, className: cn(LOOK, className), 'aria-label': 'Export' };
  const label = <><Download className="max-md:hidden" /><span className="@max-[430px]/filebar:hidden">Export</span></>;
  if (file.type === 'notes') return <NoteExport trigger={props} label={label} />;
  if (file.type === 'erd') return <DiagramExport file={file} trigger={props} label={label} />;
  if (file.type === 'flowchart') return <FlowchartExport trigger={props} label={label} />;
  return <Button {...props} onClick={() => requestDrawingExport(file.uid)}>{label}</Button>;
}

interface ExportProps { trigger: Trigger; label: React.ReactNode }

function DiagramExport({ file, trigger, label }: ExportProps & { file: OpenFile }) {
  const [isOpen, setIsOpen] = useState(false);
  const { nodes, edges } = useSettledERDCanvas();
  const { handleHeaderExportImage } = useWorkspace();
  // The structure of a live database is exported in the DB Client.
  if ((file.document?.source_type ?? file.document?.sourceType) === 'production_db') return null;
  return <>
    <Button {...trigger} aria-haspopup="dialog" onClick={() => setIsOpen(true)}>{label}</Button>
    {isOpen && <Suspense fallback={null}>
      <ExportAllDialog open onOpenChange={setIsOpen} nodes={nodes} edges={edges} fileUid={file.uid} fileName={file.name || 'Untitled'} dbmlSource={file.document?.dbml_source} onDownloadImage={handleHeaderExportImage} />
    </Suspense>}
  </>;
}

function FlowchartExport({ trigger, label }: ExportProps) {
  const { flowchartExportHandler } = useWorkspace();
  return <Button {...trigger} disabled={trigger.disabled || !flowchartExportHandler} aria-haspopup="dialog" onClick={() => flowchartExportHandler?.exportAll()}>{label}</Button>;
}

function NoteExport({ trigger, label }: ExportProps) {
  const { handleCopyMarkdown, executeExportMarkdown } = useWorkspace();
  const [format, setFormat] = useState<NoteExportFormat | null>(null);
  return <>
    <DropdownMenu>
      <DropdownMenuTrigger render={<Button {...trigger} />}>{label}</DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-60" aria-label="Export this note">
        <DropdownMenuItem onClick={handleCopyMarkdown}><Copy />Copy as Markdown</DropdownMenuItem>
        <DropdownMenuSeparator />
        <DropdownMenuItem onClick={executeExportMarkdown}><Download />Markdown<Extension>.md</Extension></DropdownMenuItem>
        <DropdownMenuItem onClick={() => setFormat('pdf')}><FileText />PDF<Extension>.pdf</Extension></DropdownMenuItem>
        <DropdownMenuItem onClick={() => setFormat('word')}><FileType />Word<Extension>.docx</Extension></DropdownMenuItem>
        <DropdownMenuItem onClick={() => setFormat('print')}><Printer />Print</DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
    {format && <NoteExportDialog isOpen initialFormat={format} onClose={() => setFormat(null)} />}
  </>;
}

const Extension = ({ children }: { children: string }) => <span className="ml-auto font-mono text-xs text-muted-foreground">{children}</span>;
