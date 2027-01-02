import { MessageCircle } from 'lucide-react';
import { CapsuleButton } from '@/components/ui/capsule';
import { cn } from '@/lib/utils';
import { requestCollaboration, useFileCollaboration } from '@/lib/file-collaboration';

/** The open comments of a Team file, with a dot while some are unread. Nothing for a file that has no comments to show. */
export function CommentsCount({ fileId, className }: { fileId: string | undefined; className?: string }) {
  const collaboration = useFileCollaboration(fileId);
  if (!fileId || !collaboration) return null;
  const { openComments, unread } = collaboration;
  const name = [`Comments on this file, ${openComments} open`, unread.comments > 0 && `${unread.comments} unread`].filter(Boolean).join(', ');
  return (
    <CapsuleButton size="row" className={cn('gap-1.5', className)} aria-label={name} title="Comments on this file" aria-pressed={collaboration.openTab === 'comments'} data-collaboration-trigger
      onClick={event => requestCollaboration({ fileId, tab: 'comments', anchor: event.currentTarget })}>
      <MessageCircle /><span className="tabular-nums">{openComments}</span>
      {unread.comments > 0 && <span aria-hidden="true" className="size-1.5 rounded-full bg-info" />}
    </CapsuleButton>
  );
}
