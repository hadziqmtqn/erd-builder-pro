import type { ReactNode } from 'react';
import { Eye, FolderOpen, MessageCircle } from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { Skeleton } from '@/components/ui/skeleton';
import { longFileTime } from '@/lib/file-time';
import type { ProjectCount } from '@/lib/project-counts';
import { timeInSentence } from './project-file';

/** What a member with less than edit access may do in a Project. */
export type LimitedRole = 'viewer' | 'commenter';

const ROLE = {
  commenter: { icon: MessageCircle, label: 'Comment only', note: 'You can comment on the files here, add new ones, and edit the files you made.', ownNote: 'A Team Manager limited you to comments here, also on the files you made.' },
  viewer: { icon: Eye, label: 'View only', note: 'You can read the files here, and edit the ones you made.', ownNote: 'A Team Manager limited you to reading here, also the files you made.' },
};

interface ProjectHeaderProps {
  /** Null while the Projects load. */
  name: string | null;
  isUnassigned: boolean;
  count: ProjectCount | null;
  role: LimitedRole | null;
  /** The role also covers the files the user made, because they created the Project (COL-007). */
  isLimitedCreator: boolean;
  action?: ReactNode;
}

export function ProjectHeader({ name, isUnassigned, count, role, isLimitedCreator, action }: ProjectHeaderProps) {
  const access = role && ROLE[role];
  const files = count && `${count.files} ${count.files === 1 ? 'file' : 'files'}${count.updatedAt ? `, updated ${timeInSentence(longFileTime(count.updatedAt))}` : ''}`;
  const note = isUnassigned ? 'Move a file to a project with Rename or move.' : access && (isLimitedCreator ? access.ownNote : access.note);
  return (
    <header className="flex shrink-0 items-center justify-between gap-3">
      <div className="flex min-w-0 items-center gap-3">
        <span className="flex size-10 shrink-0 items-center justify-center rounded-lg bg-muted"><FolderOpen className="size-5" aria-hidden="true" /></span>
        <div className="min-w-0">
          <div className="flex min-w-0 items-center gap-2.5">
            {name ? <h1 title={name} className="truncate text-[28px] leading-8 font-semibold tracking-tight max-md:text-xl">{name}</h1> : <Skeleton className="my-1 h-6 w-40" />}
            {access && <Badge variant="outline"><access.icon aria-hidden="true" />{access.label}</Badge>}
          </div>
          <div className="text-[13px] text-muted-foreground">{files ? [files, note].filter(Boolean).join('. ') : note ?? <Skeleton className="my-1 h-3 w-40 rounded-full" />}</div>
        </div>
      </div>
      {action}
    </header>
  );
}
