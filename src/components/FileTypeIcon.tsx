import { FILE_TYPE_LOOK, type FileTypeName } from '@/lib/file-type-look';
import { cn } from '@/lib/utils';

/** The icon of a file type in its own color. */
export function FileTypeIcon({ type, className }: { type: FileTypeName; className?: string }) {
  const { icon: Icon, color } = FILE_TYPE_LOOK[type];
  return <Icon aria-hidden="true" className={cn('size-4 shrink-0', color, className)} />;
}

/** The icon of a file type on a tinted tile. */
export function FileTypeTile({ type, className }: { type: FileTypeName; className?: string }) {
  const { icon: Icon, tile } = FILE_TYPE_LOOK[type];
  return <span className={cn('flex size-8 shrink-0 items-center justify-center rounded-lg', tile, className)}><Icon aria-hidden="true" className="size-4" /></span>;
}
