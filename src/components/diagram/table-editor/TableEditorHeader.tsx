import type { ReactNode } from 'react';
import { ArrowUpToLine, ChevronLeft, CodeXml, Copy, Ellipsis, MessageCircle, Trash2, X } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { CutName } from '@/components/ui/cut-name';
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from '@/components/ui/dropdown-menu';
import { cn } from '@/lib/utils';

const ICON = 'size-7.5 shrink-0 rounded-full pointer-coarse:size-11';

/** The top of a panel: back to what was there before, its title, and close. */
export function PanelHeader({ title, back, close, children, className }: {
  title: ReactNode; back?: { label: string; onClick: () => void }; close?: { label: string; onClick: () => void }; children?: ReactNode; className?: string;
}) {
  return (
    <header className={cn('flex h-13 shrink-0 items-center gap-1 pr-2.5', back ? 'pl-2.5' : 'pl-4.5', className)}>
      {back && <Button type="button" variant="ghost" size="icon" aria-label={back.label} title={back.label} onClick={back.onClick} className={ICON}><ChevronLeft className="size-4.5" /></Button>}
      <h2 className="min-w-0 flex-1 text-base leading-tight font-semibold tracking-tight">{title}</h2>
      {children}
      {close && <Button type="button" variant="ghost" size="icon" aria-label={close.label} title="Close" onClick={close.onClick} className={ICON}><X /></Button>}
    </header>
  );
}

interface TableEditorHeaderProps {
  name: string;
  back?: { label: string; onClick: () => void };
  onClose?: () => void;
  onComment?: () => void;
  onDuplicate?: () => void;
  onCopySql?: () => void;
  onKeysFirst: () => void;
  onDelete: () => void;
}

/** On a phone the name field lies over the title, see `PropertiesPanel`. */
export function TableEditorHeader({ name, back, onClose, onComment, onDuplicate, onCopySql, onKeysFirst, onDelete }: TableEditorHeaderProps) {
  return (
    <PanelHeader title={<CutName name={name} className="max-md:invisible" />} back={back} close={onClose && { label: 'Close table editor', onClick: onClose }}>
      <DropdownMenu>
        <DropdownMenuTrigger render={<Button type="button" variant="ghost" size="icon" aria-label="Table actions" title="Table actions" className={ICON}><Ellipsis /></Button>} />
        <DropdownMenuContent align="end" className="w-60">
          {onComment && <><DropdownMenuItem onClick={onComment}><MessageCircle />Comment on this table</DropdownMenuItem><DropdownMenuSeparator /></>}
          {onDuplicate && <DropdownMenuItem onClick={onDuplicate}><Copy />Duplicate</DropdownMenuItem>}
          {onCopySql && <DropdownMenuItem onClick={onCopySql}><CodeXml />Copy as SQL</DropdownMenuItem>}
          <DropdownMenuItem onClick={onKeysFirst}><ArrowUpToLine />Primary keys to top</DropdownMenuItem>
          <DropdownMenuSeparator />
          <DropdownMenuItem variant="destructive" onClick={onDelete}><Trash2 />Delete table</DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
    </PanelHeader>
  );
}
