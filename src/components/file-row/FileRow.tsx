import { useState } from 'react';
import { ChevronRight, Globe, Loader2, Share2, WifiOff, X } from 'lucide-react';
import { useNavigate } from 'react-router-dom';
import { Alert, AlertText } from '@/components/ui/alert';
import { BottomSheet } from '@/components/ui/bottom-sheet';
import { Button } from '@/components/ui/button';
import { Capsule, CapsuleButton } from '@/components/ui/capsule';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { Skeleton } from '@/components/ui/skeleton';
import { ProjectAccessDialog } from '@/components/team/ProjectAccessDialog';
import { CalculationGuide } from '@/components/editor/panels/CalculationGuide';
import { useIsMobile } from '@/hooks/use-mobile';
import { projectPath, useFileActions } from '@/hooks/useFileActions';
import { useFileSaveStatus } from '@/hooks/useFileSaveStatus';
import { useOpenFile, type FileTarget } from '@/hooks/useOpenFile';
import { useRightPanelInset } from '@/hooks/useRightPanelInset';
import { useShareSettings } from '@/hooks/useShareSettings';
import { useWorkspace } from '@/providers/WorkspaceContext';
import { CommentsCount } from './FileComments';
import { FileAccessBadge, FileAccessNotice, useFileAccess } from './FileAccess';
import { FileExport } from './FileExport';
import { FileMenu } from './FileMenu';
import { FilePhoneBar } from './FilePhoneBar';
import { SaveStatus } from './SaveStatus';
import { ShareForm } from './ShareForm';

export interface FileRowProps {
  target: FileTarget;
  /** The Team of the file, for the Share panel. */
  teamName?: string;
  /** Closes the pane of the file; only in split view. */
  onClose?: () => void;
  isClosing?: boolean;
}

const PANEL_GAP = 10;

/** One row per open file, between the top bar and its canvas: what it is, whether it is saved, and what can be done with it. */
export function FileRow({ target, teamName, onClose, isClosing }: FileRowProps) {
  const workspace = useWorkspace();
  const navigate = useNavigate();
  const isPhone = useIsMobile();
  const { ref, inset } = useRightPanelInset();
  const file = useOpenFile(target);
  const { document } = file;
  const { isOnline, isGuest } = workspace;
  // While its content loads there is nothing to say about it yet: it is not "Saved" before it is there.
  const save = useFileSaveStatus(document && !file.isLoading ? file : null);
  const access = useFileAccess(document);
  const [hiddenNotice, setHiddenNotice] = useState<string | null>(null);
  const isNoticeOpen = access !== null && hiddenNotice !== file.uid;
  const [isShareOpen, setIsShareOpen] = useState(false);
  const [isGuideOpen, setIsGuideOpen] = useState(false);
  const [accessProject, setAccessProject] = useState<{ id: string; name: string } | null>(null);
  const share = useShareSettings({
    type: file.type, id: document?.id, uid: String(document?.uid ?? file.uid), onSaved: workspace.handleHeaderSettingsSaved,
    stored: document && { is_public: document.is_public, share_token: document.share_token, expiry_date: document.expiry_date },
  });
  const { actions, isOwner } = useFileActions(file, { isPublic: share.saved.isPublic, isSettled: save.status === 'saved' || access !== null, openGuide: () => setIsGuideOpen(true) });
  // A guest has no server file to share; someone else's file is theirs to share (DATA-004).
  const canShare = isOwner && !isGuest && Boolean(document?.uid);
  const isTeamFile = file.project?.team_id != null || file.project?.teamId != null;
  const canManageAccess = isTeamFile && (file.project?.access_role === 'owner' || file.project?.access_role === 'manager');
  const name = file.name || 'Untitled';

  const shareForm = <ShareForm name={name} settings={share} isOnline={isOnline} teamName={isTeamFile ? teamName : undefined} onClose={() => setIsShareOpen(false)}
    onManageAccess={canManageAccess && file.project ? () => { setIsShareOpen(false); setAccessProject({ id: file.project!.id, name: file.project!.name }); } : undefined} />;
  const status = !document ? null : access
    ? <FileAccessBadge access={access} isOpen={isNoticeOpen} onToggle={() => setHiddenNotice(isNoticeOpen ? file.uid : null)} />
    : <SaveStatus status={save.status} isGuest={isGuest} onRetry={save.retry} />;
  const noteContent = file.type === 'notes' ? document?.content : undefined;

  return (
    <div ref={ref} data-file-row className="pointer-events-none relative z-10 flex shrink-0 flex-col gap-2 pb-2 max-md:pb-0" style={isPhone ? undefined : { marginRight: `max(${inset && inset + PANEL_GAP}px, var(--file-panel-w, 0px))` }}>
      {/* Only this row gives up its texts when a pane is narrow; the bar of a phone has room for them. */}
      <div className={isPhone ? undefined : '@container/filebar'}>
        {isPhone
          ? <FilePhoneBar file={file} status={status} actions={actions} noteContent={noteContent} onShare={canShare ? () => setIsShareOpen(true) : undefined} />
          : <div className="flex items-center gap-2">
            {(file.name || !file.failure) && <Capsule size="row" aria-label={name} className="shrink gap-2 pr-1 pl-3.75 text-[13px] pointer-coarse:pr-2.5 pointer-coarse:pl-4">
              {file.projectName && <span className="flex shrink-0 items-center gap-1.5 text-muted-foreground @max-[640px]/filebar:hidden">
                <button type="button" onClick={() => navigate(projectPath(file.project))} title="Go to the project"
                  className="max-w-40 cursor-pointer truncate rounded-sm outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring pointer-coarse:min-h-11">{file.projectName}</button>
                <ChevronRight aria-hidden="true" className="size-3" />
              </span>}
              {file.name ? <h1 title={name} className="max-w-50 min-w-0 truncate font-semibold @max-[760px]/filebar:max-w-35">{name}</h1> : <Skeleton className="h-3.5 w-28" />}
              {status}
              <FileMenu name={name} actions={actions} noteContent={noteContent} />
            </Capsule>}
            <span className="flex-1" />
            {(canShare || document?.uid) && <FileTools fileId={document?.uid}>
              {canShare && <Popover open={isShareOpen} onOpenChange={setIsShareOpen}>
                <PopoverTrigger render={<CapsuleButton size="row" aria-label={share.saved.isPublic ? 'Share, public link is on' : 'Share'} title="Share" />}>
                  {share.saved.isPublic ? <Globe /> : <Share2 />}<span className="@max-[640px]/filebar:hidden">Share</span>
                </PopoverTrigger>
                <PopoverContent align="end" sideOffset={10} className="max-h-(--available-height) w-85 overflow-y-auto rounded-bubble p-1">{shareForm}</PopoverContent>
              </Popover>}
            </FileTools>}
            <FileExport file={file} />
            {onClose && <Capsule size="row"><CapsuleButton size="row-icon" aria-label={`Close pane: ${name}`} title="Close pane" data-pane-close disabled={isClosing} onClick={onClose}><X /></CapsuleButton></Capsule>}
          </div>}
      </div>
      <FileAlert isStoreFailing={save.isStoreFailing} isOffline={!isOnline && !isGuest && Boolean(document) && access === null} onRetry={save.retry} />
      {access && isNoticeOpen && <div className="max-md:px-3 max-md:pt-2"><FileAccessNotice access={access} onHide={() => setHiddenNotice(file.uid)}
        canDuplicate={!isGuest && (file.type === 'notes' || file.type === 'drawings')} onDuplicate={workspace.handleDuplicate} /></div>}
      {isPhone && canShare && <BottomSheet open={isShareOpen} onOpenChange={setIsShareOpen} title={`Share ${name}`}>{shareForm}</BottomSheet>}
      <ProjectAccessDialog project={accessProject} onOpenChange={open => { if (!open) setAccessProject(null); }} />
      {file.type === 'notes' && <CalculationGuide open={isGuideOpen} onOpenChange={setIsGuideOpen} />}
    </div>
  );
}

/** Comments and Share in one capsule; no capsule when the file has neither. */
function FileTools({ fileId, children }: { fileId?: string; children: React.ReactNode }) {
  return <Capsule size="row" className="empty:hidden"><CommentsCount fileId={fileId} />{children}</Capsule>;
}

/** A state of this one file that goes on, between its row and its canvas. At most one: changes that are not kept anywhere come first. */
function FileAlert({ isStoreFailing, isOffline, onRetry }: { isStoreFailing: boolean; isOffline: boolean; onRetry: () => void }) {
  const [isTrying, setIsTrying] = useState(false);
  if (!isStoreFailing && !isOffline) return null;
  const tryAgain = () => { setIsTrying(true); onRetry(); setTimeout(() => setIsTrying(false), 1_000); };
  return (
    <div className="max-md:px-3 max-md:pt-2">
      {isStoreFailing
        ? <Alert variant="destructive" className="pointer-events-auto">
          <AlertText title="Your changes are not saved">This browser could not store them. Its storage may be full. Keep this tab open while we keep trying.</AlertText>
          <Button type="button" variant="outline" size="sm" className="pointer-coarse:h-11" disabled={isTrying} onClick={tryAgain}>{isTrying && <Loader2 aria-hidden="true" className="animate-spin" />}Try again</Button>
        </Alert>
        : <Alert variant="warning" icon={WifiOff} className="pointer-events-auto">
          <AlertText title="You are offline">You can keep working on this file. Changes stay in this browser and are sent when the connection is back.</AlertText>
        </Alert>}
    </div>
  );
}
