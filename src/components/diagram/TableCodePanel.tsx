import { useMemo, useState } from 'react';
import { Check, Copy } from 'lucide-react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { CodeView } from '@/components/modals/CodeView';
import { ExportFormatSelect } from '@/components/modals/ExportFormatSelect';
import { erdToDBML } from '@/lib/dbml-converter';
import { exportFormat, tableCode, type ExportFormat } from '@/lib/export-formats';
import { useWorkspace } from '@/providers/WorkspaceProvider';
import type { Entity } from '@/types';

/** The code of one table, to read and to copy. */
export default function TableCodePanel({ entity }: { entity: Entity }) {
  const { resolvedTheme } = useWorkspace();
  const [format, setFormat] = useState<ExportFormat>('mysql');
  const [isCopied, setIsCopied] = useState(false);
  const code = useMemo(() => format === 'dbml'
    ? erdToDBML([{ id: entity.id, type: 'entity', position: { x: entity.x, y: entity.y }, data: entity }], [])
    : tableCode(format, entity), [entity, format]);

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(code);
      setIsCopied(true);
      setTimeout(() => setIsCopied(false), 2000);
    } catch {
      toast.error('Could not copy the code', { description: 'Your browser did not allow it. Select the text and copy it yourself.' });
    }
  };

  return (
    <div className="overflow-hidden rounded-tile border border-border bg-inset-surface">
      <div className="flex h-9.5 items-center justify-between pr-1.5 pl-1 pointer-coarse:h-12">
        <ExportFormatSelect value={format} onChange={setFormat} className="h-7 w-auto gap-1.5 rounded-md border-transparent bg-transparent px-2.5 text-[13px] font-medium text-muted-foreground hover:bg-muted hover:text-foreground pointer-coarse:h-11" />
        <Button type="button" variant="ghost" size="icon" aria-label="Copy code" title="Copy code" onClick={copy} className="size-7.5 rounded-full pointer-coarse:size-11">
          {isCopied ? <Check className="text-success" /> : <Copy />}
        </Button>
      </div>
      <CodeView code={code} language={exportFormat(format).language} theme={resolvedTheme} label="Code for this table" />
    </div>
  );
}
