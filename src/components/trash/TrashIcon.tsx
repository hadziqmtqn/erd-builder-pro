import { Folder, type LucideIcon } from 'lucide-react';
import { FileTypeTile } from '@/components/FileTypeIcon';
import { FILE_TYPE_LOOK } from '@/lib/file-type-look';
import type { TrashType } from '@/lib/trash';
import { cn } from '@/lib/utils';

export const iconOf = (type: TrashType): { icon: LucideIcon; color: string } => type === 'project' ? { icon: Folder, color: 'text-muted-foreground' } : FILE_TYPE_LOOK[type];

export function TrashIcon({ type, className }: { type: TrashType; className?: string }) {
  const { icon: Icon, color } = iconOf(type);
  return <Icon aria-hidden="true" className={cn('size-4 shrink-0', color, className)} />;
}

export function TrashTile({ type }: { type: TrashType }) {
  if (type !== 'project') return <FileTypeTile type={type} className="size-7.5" />;
  return <span className="flex size-7.5 shrink-0 items-center justify-center rounded-lg bg-muted text-muted-foreground"><Folder aria-hidden="true" className="size-4" /></span>;
}
