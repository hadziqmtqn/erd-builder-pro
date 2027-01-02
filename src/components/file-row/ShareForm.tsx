import { useId, useState, type FormEvent } from 'react';
import { Copy, Globe, Loader2, Lock, RefreshCw, Users } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Switch } from '@/components/ui/switch';
import { copyText } from '@/lib/clipboard';
import { notify } from '@/lib/notify';
import { daysProblem, expiryOf, newAccessCode } from '@/lib/share-settings';
import type { ShareSettings } from '@/hooks/useShareSettings';

const Hint = ({ id, children }: { id?: string; children: React.ReactNode }) => <p id={id} className="text-xs text-muted-foreground">{children}</p>;

/** The public link of one file, and for a Team file the way to its access. */
export function ShareForm({ name, settings, teamName, isOnline, onManageAccess, onClose }: {
  name: string; settings: ShareSettings; teamName?: string; isOnline: boolean; onManageAccess?: () => void; onClose: () => void;
}) {
  const id = useId();
  const { saved, draft, link, change, hasChanges, isSaving } = settings;
  const [isTouched, setIsTouched] = useState(false);
  // The field is not there while public access is off, so what it holds does not count then.
  const problem = draft.isPublic ? daysProblem(draft.days) : null;
  const ends = expiryOf(draft.days);
  const submit = async (event: FormEvent) => {
    event.preventDefault();
    setIsTouched(true);
    if (!problem && await settings.save()) onClose();
  };
  const copy = async () => {
    if (await copyText(link)) notify.success('Public link copied');
    else notify.error('The link was not copied', { description: 'Your browser did not allow it. Select the link and copy it yourself.' });
  };
  return (
    <form onSubmit={submit} className="grid gap-4 p-3" aria-label={`Share ${name}`}>
      <h2 className="truncate text-[15px] font-semibold">Share {name}</h2>
      <div className="flex items-start gap-3">
        <label htmlFor={`${id}-public`} className="grid min-w-0 flex-1 gap-0.5">
          <span className="flex items-center gap-2 font-medium">{draft.isPublic ? <Globe aria-hidden="true" className="size-4" /> : <Lock aria-hidden="true" className="size-4" />}Public access</span>
          <span id={`${id}-public-hint`} className="text-xs text-muted-foreground">{draft.isPublic ? 'Anyone with the link can view this file. No account needed.' : teamName ? `Only ${teamName} can open this file.` : 'Only you can open this file.'}</span>
        </label>
        <Switch id={`${id}-public`} className="mt-2" aria-describedby={`${id}-public-hint`} checked={draft.isPublic} onCheckedChange={isPublic => change({ isPublic })} />
      </div>
      {draft.isPublic && <>
        <div className="grid gap-1.5">
          <label htmlFor={`${id}-link`} className="text-sm font-medium">Public link</label>
          <div className="flex gap-2">
            <Input id={`${id}-link`} readOnly value={link} className="min-w-0 flex-1" onFocus={event => event.currentTarget.select()} />
            <Button type="button" variant="secondary" size="icon" aria-label="Copy link" className="pointer-coarse:size-11"
              disabled={!saved.isPublic} title={saved.isPublic ? 'Copy link' : 'The link works after you save'} onClick={() => void copy()}><Copy /></Button>
          </div>
        </div>
        <div className="grid gap-1.5">
          <div className="flex items-center justify-between">
            <label htmlFor={`${id}-code`} className="text-sm font-medium">Access code</label>
            <Button type="button" variant="ghost" size="sm" className="-my-1 pointer-coarse:h-11" onClick={() => change({ code: newAccessCode() })}><RefreshCw />Generate</Button>
          </div>
          <Input id={`${id}-code`} value={draft.code} placeholder="None" autoComplete="off" spellCheck={false} className="font-mono" aria-describedby={`${id}-code-hint`} onChange={event => change({ code: event.target.value })} />
          <Hint id={`${id}-code-hint`}>People type this before the file opens. The link does not contain it.</Hint>
        </div>
        <div className="grid gap-1.5">
          <label htmlFor={`${id}-days`} className="text-sm font-medium">Duration</label>
          <div className="relative">
            <Input id={`${id}-days`} inputMode="numeric" value={draft.days} placeholder="Forever" className="pr-12" aria-describedby={`${id}-days-hint`}
              aria-invalid={isTouched && Boolean(problem)} onBlur={() => setIsTouched(true)} onChange={event => change({ days: event.target.value })} />
            <span aria-hidden="true" className="pointer-events-none absolute top-1/2 right-3 -translate-y-1/2 text-[13px] text-muted-foreground">days</span>
          </div>
          {isTouched && problem ? <p id={`${id}-days-hint`} role="alert" className="text-xs text-destructive">{problem}</p>
            : <Hint id={`${id}-days-hint`}>{ends ? `The link stops working on ${ends.toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' })}.` : 'The link works until you turn it off.'}</Hint>}
        </div>
      </>}
      {teamName && <div className="flex items-center gap-3 border-t pt-3">
        <div className="min-w-0 flex-1"><p className="truncate font-medium">{teamName}</p><Hint>Access follows the project.</Hint></div>
        {onManageAccess && <Button type="button" variant="secondary" size="sm" className="pointer-coarse:h-11" onClick={onManageAccess}><Users />Manage access</Button>}
      </div>}
      <div className="flex items-center justify-end gap-2 border-t pt-3">
        {hasChanges && <span className="mr-auto text-xs text-muted-foreground">Not saved yet</span>}
        <Button type="button" variant="ghost" disabled={isSaving} onClick={() => { settings.reset(); setIsTouched(false); onClose(); }}>Cancel</Button>
        <Button type="submit" disabled={!hasChanges || isSaving || !isOnline} title={isOnline ? undefined : 'You are offline'}>
          {isSaving && <Loader2 aria-hidden="true" className="animate-spin" />}{draft.isPublic && !saved.isPublic ? 'Save and copy link' : 'Save changes'}
        </Button>
      </div>
    </form>
  );
}
