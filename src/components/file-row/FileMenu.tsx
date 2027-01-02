import { Ellipsis } from 'lucide-react';
import { DropdownMenu, DropdownMenuContent, DropdownMenuSub, DropdownMenuSubContent, DropdownMenuSubTrigger, DropdownMenuTrigger } from '@/components/ui/dropdown-menu';
import { CapsuleButton } from '@/components/ui/capsule';
import { textStats, type TextStats } from '@/lib/text-stats';
import type { FileAction } from '@/hooks/useFileActions';
import { FileActionItems } from './FileActionItems';

/** The rest of what the user can do with a file, after the name in its row. */
export function FileMenu({ name, actions, noteContent }: { name: string; actions: FileAction[]; noteContent?: string }) {
  return (
    <DropdownMenu>
      <DropdownMenuTrigger render={<CapsuleButton size="row-icon" className="-ml-0.5 text-muted-foreground" aria-label={`File actions: ${name}`} title="File actions" disabled={!actions.length} />}>
        <Ellipsis />
      </DropdownMenuTrigger>
      <DropdownMenuContent align="start" className="w-52">
        <FileActionItems menu="dropdown" name={name} actions={actions} renderAction={action => action.key === 'stats' ? <TextStatsMenu action={action} content={noteContent} /> : null} />
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

const STAT_LABELS: [keyof TextStats, string][] = [['words', 'Words'], ['sentences', 'Sentences'], ['paragraphs', 'Paragraphs'], ['characters', 'Characters']];

export function TextStatsList({ content, className }: { content?: string; className?: string }) {
  const stats = textStats(content);
  return <dl className={className}>{STAT_LABELS.map(([key, label]) => (
    <div key={key} className="flex justify-between gap-6 text-[13px]"><dt className="text-muted-foreground">{label}</dt><dd className="font-medium tabular-nums">{stats[key].toLocaleString()}</dd></div>
  ))}</dl>;
}

const TextStatsMenu = ({ action, content }: { action: FileAction; content?: string }) => (
  <DropdownMenuSub>
    <DropdownMenuSubTrigger><action.icon /><span>{action.label}</span></DropdownMenuSubTrigger>
    <DropdownMenuSubContent className="w-48"><TextStatsList content={content} className="grid gap-1.5 px-2.5 py-1.5" /></DropdownMenuSubContent>
  </DropdownMenuSub>
);
