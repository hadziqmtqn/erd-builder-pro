import React from 'react';
import { AlertTriangle, Bot, FilePlus2, FilePen, FolderPlus, History, Loader2 } from 'lucide-react';
import {
  AlertDialog, AlertDialogBody, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogMedia, AlertDialogTitle,
} from '@/components/ui/alert-dialog';
import { useLocation } from 'react-router-dom';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { Dialog, DialogBody, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { apiFetch } from '@/lib/api';
import { useWorkspace } from '@/providers/WorkspaceProvider';

type PreviewItem = { op: string; label: string; detail: string; excerpt?: string; warnings: string[]; removes?: string[] };
type Proposal = {
  id: string;
  client_name: string | null;
  workspace_name?: string | null;
  summary: string;
  preview: PreviewItem[];
  scope: { categories: Array<'projects' | 'files'>; once_only: string[]; change_count: number };
  status: string;
  result: { ok?: boolean; error?: string; applied?: unknown[] } | null;
  expires_at: string;
};
type Decision = 'allow_once' | 'always_allow' | 'reject';

const POLL_MS = 3000;

function opIcon(op: string) {
  if (op === 'create_project') return FolderPlus;
  if (op === 'restore_history') return History;
  return op.startsWith('create_') ? FilePlus2 : FilePen;
}

function minutesLeft(expiresAt: string) {
  return Math.max(0, Math.ceil((new Date(expiresAt).getTime() - Date.now()) / 60_000));
}

/** ERD-009: the only place an MCP write is approved. The agent waits until the user decides here. */
export function McpApprovalPrompt() {
  const { fetchProjects, fetchNotes, fetchFlowcharts, fetchDiagrams, triggerTableRefresh } = useWorkspace() as any;
  const [queue, setQueue] = React.useState<Proposal[]>([]);
  const [deciding, setDeciding] = React.useState<Decision | null>(null);
  const dismissed = React.useRef(new Set<string>());
  // Web installs have no local MCP: the route answers 404 and polling stops for this page.
  const unavailable = React.useRef(false);
  // The approval link an agent shares (/mcp/approvals/:id) puts its own request first.
  const linkedId = useLocation().pathname.match(/^\/mcp\/approvals\/([^/]+)$/)?.[1] ?? null;
  const open = queue.filter(proposal => !dismissed.current.has(proposal.id));
  const current = open.find(proposal => proposal.id === linkedId) ?? open[0] ?? null;

  const load = React.useCallback(async () => {
    if (unavailable.current || document.visibilityState === 'hidden') return;
    try {
      const response = await apiFetch('/api/mcp/local/proposals');
      if (response.status === 404) unavailable.current = true;
      if (!response.ok) return;
      const body = await response.json();
      setQueue(Array.isArray(body.proposals) ? body.proposals : []);
    } catch {
      // The next poll tries again; a closed server is reported elsewhere.
    }
  }, []);

  React.useEffect(() => {
    void load();
    const timer = window.setInterval(() => void load(), POLL_MS);
    document.addEventListener('visibilitychange', load);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener('visibilitychange', load);
    };
  }, [load]);

  const refreshWorkspace = React.useCallback(() => {
    void fetchProjects?.(false, '');
    void fetchNotes?.(false, 'all', '', null, 10, undefined, { silent: true });
    void fetchFlowcharts?.(false, 'all', '', null, 10, undefined, { silent: true });
    void fetchDiagrams?.(false, 'all', '', null, 10, undefined, { silent: true });
    triggerTableRefresh?.();
  }, [fetchProjects, fetchNotes, fetchFlowcharts, fetchDiagrams, triggerTableRefresh]);

  // The agent applies an approved proposal; follow it so the new files show up without a reload.
  const followApply = React.useCallback(async (id: string) => {
    const deadline = Date.now() + 10 * 60_000;
    while (Date.now() < deadline) {
      await new Promise(resolve => setTimeout(resolve, 1500));
      const response = await apiFetch(`/api/mcp/local/proposals/${id}`).catch(() => null);
      if (!response?.ok) return;
      const { proposal } = await response.json() as { proposal: Proposal };
      if (proposal.status === 'applied') {
        refreshWorkspace();
        toast.success('The AI agent applied the approved changes.');
        return;
      }
      if (proposal.status === 'failed') {
        refreshWorkspace();
        toast.error('The approved changes could not be applied completely.', { description: proposal.result?.error });
        return;
      }
    }
  }, [refreshWorkspace]);

  const decide = async (decision: Decision) => {
    if (!current) return;
    setDeciding(decision);
    try {
      const response = await apiFetch(`/api/mcp/local/proposals/${current.id}/decision`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ decision }),
      });
      const body = await response.json().catch(() => ({}));
      if (!response.ok) {
        toast.error(body.error || 'The decision could not be saved.');
      } else if (decision === 'reject') {
        toast.info('Request rejected. Nothing was changed.');
      } else {
        toast.success(decision === 'always_allow'
          ? `Allowed. ${current.client_name || 'This agent'} will not ask again for this kind of change. You can revoke it in Settings → MCP Integration.`
          : 'Allowed once. The AI agent is applying the changes.');
        void followApply(current.id);
      }
      dismissed.current.add(current.id);
      setQueue(items => items.filter(item => item.id !== current.id));
    } finally {
      setDeciding(null);
    }
  };

  if (!current) return null;
  const agent = current.client_name || 'An AI agent';
  const where = current.workspace_name ? ` in Team ${current.workspace_name}` : '';
  const remaining = queue.filter(proposal => !dismissed.current.has(proposal.id)).length;
  const createsProject = current.scope.categories.includes('projects');
  const canAlwaysAllow = Boolean(current.client_name) && current.scope.once_only.length === 0;
  const busy = deciding !== null;
  const spinner = (decision: Decision) => deciding === decision && <Loader2 className="size-4 animate-spin" />;
  const waiting = remaining > 1 ? ` ${remaining - 1} more request${remaining > 2 ? 's' : ''} waiting.` : '';

  const onceOnlyNotice = current.scope.once_only.length > 0 && (
    <div className="rounded-md border border-amber-500/40 bg-amber-500/10 p-3 text-xs text-amber-800 dark:text-amber-300">
      <p className="font-medium">Only "Allow once" is offered for this request:</p>
      <ul className="mt-1 list-disc space-y-0.5 pl-4">
        {current.scope.once_only.map(reason => <li key={reason}>{reason}</li>)}
      </ul>
    </div>
  );

  const buttons = (cancelLabel: string) => (
    <>
      <Button variant="outline" onClick={() => void decide('reject')} disabled={busy}>{spinner('reject')}{cancelLabel}</Button>
      <Button variant="secondary" onClick={() => void decide('allow_once')} disabled={busy}>{spinner('allow_once')}Allow once</Button>
      {canAlwaysAllow && (
        <Button onClick={() => void decide('always_allow')} disabled={busy}>{spinner('always_allow')}Always allow</Button>
      )}
    </>
  );

  // A new Project is confirmed in an alert, so it never looks like an ordinary file request.
  if (createsProject) {
    const projects = current.preview.filter(item => item.op === 'create_project');
    const files = current.preview.filter(item => item.op !== 'create_project');
    return (
      <AlertDialog open onOpenChange={() => undefined}>
        <AlertDialogContent className="sm:max-w-md">
          <AlertDialogHeader>
            <AlertDialogMedia className="bg-primary/10">
              <FolderPlus className="size-5 text-primary" aria-hidden />
            </AlertDialogMedia>
            <AlertDialogTitle>Create {projects.length === 1 ? 'a new Project' : `${projects.length} new Projects`}?</AlertDialogTitle>
          </AlertDialogHeader>
          <AlertDialogBody className="space-y-3">
            <AlertDialogDescription>
              {agent} asks{where} to create {projects.map(item => item.label.replace(/^Create Project /, '')).join(', ')}. {current.summary}{waiting}
            </AlertDialogDescription>
            {files.length > 0 && (
              <div className="space-y-1">
                <p className="text-xs font-medium text-muted-foreground">Files inside</p>
                <ul className="space-y-1 text-sm">
                  {files.map((item, index) => {
                    const Icon = opIcon(item.op);
                    return (
                      <li key={index} className="flex items-start gap-2">
                        <Icon className="mt-0.5 size-4 shrink-0 text-muted-foreground" aria-hidden />
                        <span className="min-w-0">{item.label.replace(/ in new Project ".*"$/, '')}{item.warnings.length > 0 && <span className="text-xs text-amber-700 dark:text-amber-400"> · {item.warnings.length} warning{item.warnings.length === 1 ? '' : 's'}</span>}</span>
                      </li>
                    );
                  })}
                </ul>
              </div>
            )}
            {onceOnlyNotice}
            <p className="text-xs text-muted-foreground">
              Expires in {minutesLeft(current.expires_at)} min.{canAlwaysAllow ? ` "Always allow" lets ${agent} create Projects without asking until you revoke it.` : ''}
            </p>
          </AlertDialogBody>
          <AlertDialogFooter>{buttons('Cancel')}</AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    );
  }

  return (
    <Dialog open onOpenChange={() => undefined}>
      <DialogContent size="lg" showCloseButton={false}>
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <Bot className="size-5 text-primary" aria-hidden />
            {agent} wants to change your files{where}
          </DialogTitle>
          <DialogDescription>
            {current.summary} Nothing is written until you allow it.{waiting}
          </DialogDescription>
        </DialogHeader>
        <DialogBody className="space-y-3">
          <ul className="space-y-2">
            {current.preview.map((item, index) => {
              const Icon = opIcon(item.op);
              return (
                <li key={index} className="rounded-md border bg-background p-3">
                  <div className="flex items-start gap-2">
                    <Icon className="mt-0.5 size-4 shrink-0 text-muted-foreground" aria-hidden />
                    <div className="min-w-0 flex-1 space-y-1">
                      <p className="text-sm font-medium">{item.label}</p>
                      {item.detail && <p className="text-xs text-muted-foreground">{item.detail}</p>}
                      {item.excerpt && (
                        <pre className="max-h-32 overflow-auto whitespace-pre-wrap rounded bg-muted/50 p-2 font-mono text-[11px] leading-relaxed text-muted-foreground">{item.excerpt}</pre>
                      )}
                      {item.warnings.length > 0 && (
                        <ul className="space-y-0.5">
                          {item.warnings.map(warning => (
                            <li key={warning} className="flex items-start gap-1.5 text-xs text-amber-700 dark:text-amber-400">
                              <AlertTriangle className="mt-0.5 size-3 shrink-0" aria-hidden />
                              {warning}
                            </li>
                          ))}
                        </ul>
                      )}
                    </div>
                  </div>
                </li>
              );
            })}
          </ul>
          {onceOnlyNotice}
          <p className="text-xs text-muted-foreground">
            Expires in {minutesLeft(current.expires_at)} min.{canAlwaysAllow ? ` "Always allow" lets ${agent} create and edit files without asking until you revoke it. Requests that remove content still ask.` : ''}
          </p>
        </DialogBody>
        <DialogFooter>{buttons('Reject')}</DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
