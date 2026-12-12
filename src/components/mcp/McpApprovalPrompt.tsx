import React from 'react';
import { AlertTriangle, Bot, FilePlus2, FilePen, FolderPlus, History, Loader2 } from 'lucide-react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { Dialog, DialogBody, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { apiFetch } from '@/lib/api';
import { useWorkspace } from '@/providers/WorkspaceProvider';

type PreviewItem = { op: string; label: string; detail: string; excerpt?: string; warnings: string[] };
type Proposal = {
  id: string;
  client_name: string | null;
  summary: string;
  preview: PreviewItem[];
  always_ask: boolean;
  status: string;
  result: { ok?: boolean; error?: string; applied?: unknown[] } | null;
  expires_at: string;
};
type Decision = 'approve' | 'approve_session' | 'reject';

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
  const current = queue.find(proposal => !dismissed.current.has(proposal.id)) ?? null;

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
        toast.success(decision === 'approve_session'
          ? 'Approved. File changes from this agent session no longer ask until it ends.'
          : 'Approved. The AI agent is applying the changes.');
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
  const remaining = queue.filter(proposal => !dismissed.current.has(proposal.id)).length;

  return (
    <Dialog open onOpenChange={() => undefined}>
      <DialogContent size="lg" showCloseButton={false}>
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <Bot className="size-5 text-primary" aria-hidden />
            {agent} wants to change your workspace
          </DialogTitle>
          <DialogDescription>
            {current.summary} Nothing is written until you approve.
            {remaining > 1 ? ` ${remaining - 1} more request${remaining > 2 ? 's' : ''} waiting.` : ''}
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
          <p className="text-xs text-muted-foreground">
            Expires in {minutesLeft(current.expires_at)} min.{' '}
            {current.always_ask
              ? 'Creating a Project or restoring a version is always confirmed, even when the session is allowed.'
              : '"Allow for this session" approves later file changes from this agent until it disconnects. A new Project is still confirmed.'}
          </p>
        </DialogBody>
        <DialogFooter>
          <Button variant="outline" onClick={() => void decide('reject')} disabled={deciding !== null}>
            {deciding === 'reject' && <Loader2 className="size-4 animate-spin" />}Reject
          </Button>
          {!current.always_ask && (
            <Button variant="secondary" onClick={() => void decide('approve_session')} disabled={deciding !== null}>
              {deciding === 'approve_session' && <Loader2 className="size-4 animate-spin" />}Allow for this session
            </Button>
          )}
          <Button onClick={() => void decide('approve')} disabled={deciding !== null}>
            {deciding === 'approve' && <Loader2 className="size-4 animate-spin" />}Approve
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
