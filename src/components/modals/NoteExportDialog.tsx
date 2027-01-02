import { useWorkspace } from '@/providers/WorkspaceContext';
import { NoteExporter } from '@/lib/exporters/note-exporter';
import { ExportNoteModal, type NoteExportFormat } from './ExportNoteModal';

export type { NoteExportFormat };

/** Exports the open Note of this workspace. */
export function NoteExportDialog({ isOpen, initialFormat, onClose }: { isOpen: boolean; initialFormat?: NoteExportFormat; onClose: () => void }) {
  const { activeNote, activeProjectName, executeExportMarkdown } = useWorkspace();
  const project = activeProjectName || undefined;
  return (
    <ExportNoteModal
      isOpen={isOpen}
      initialFormat={initialFormat}
      onClose={onClose}
      onExport={(format, options, pageSize) => {
        if (!activeNote) return;
        if (format === 'markdown') executeExportMarkdown();
        else if (format === 'pdf') NoteExporter.exportToPDF(activeNote, options, pageSize, project);
        else if (format === 'print') NoteExporter.printNote(activeNote, options, project);
        else NoteExporter.exportToWord(activeNote, options, project);
      }}
    />
  );
}
