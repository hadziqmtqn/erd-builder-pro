import React from 'react';
import { ShieldCheck } from 'lucide-react';
import { toast } from 'sonner';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { apiFetch } from '@/lib/api';
import { InfoTip } from './InfoTip';

type Grant = { client_name: string; client_label?: string | null; category: 'projects' | 'files'; created_at: string };
type RecentChange = {
  id: string;
  client_name: string | null;
  summary: string;
  status: 'applied' | 'failed' | 'rejected';
  approved_by: 'user' | 'always' | null;
  created_at: string;
};

const CATEGORY_LABEL: Record<Grant['category'], string> = { projects: 'Create Projects', files: 'Create and edit files' };
const STATUS_LABEL: Record<RecentChange['status'], string> = { applied: 'Applied', failed: 'Failed', rejected: 'Rejected' };

function when(iso: string) {
  return new Date(iso).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' });
}

/** ERD-009: standing "Always allow" grants per agent. */
export function McpAgentApprovals() {
  const [grants, setGrants] = React.useState<Grant[]>([]);
  const [busy, setBusy] = React.useState(false);

  React.useEffect(() => {
    const read = (path: string): Promise<any> => apiFetch(path).then(response => (response.ok ? response.json() : {})).catch(() => ({}));
    void read('/api/mcp/local/grants').then(body => setGrants(Array.isArray(body.grants) ? body.grants : []));
  }, []);

  const revoke = async (grant?: Grant) => {
    setBusy(true);
    try {
      const query = grant ? `?${new URLSearchParams({ client_name: grant.client_name, category: grant.category })}` : '';
      const response = await apiFetch(`/api/mcp/local/grants${query}`, { method: 'DELETE' });
      if (!response.ok) throw new Error();
      const body = await response.json();
      setGrants(Array.isArray(body.grants) ? body.grants : []);
      toast.success(grant ? `${grant.client_label || grant.client_name} will ask again before: ${CATEGORY_LABEL[grant.category].toLowerCase()}.` : 'Every AI agent will ask again before each change.');
    } catch {
      toast.error('The permission could not be revoked.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <section className="space-y-4">
      <div className="space-y-2">
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-1.5">
            <h3 className="text-sm font-semibold">Agent approvals</h3>
            <InfoTip label="About agent approvals">
              <p>An AI agent can create and edit Projects, Notes, Flowcharts, and ERDs only after you allow its request in this app. It cannot delete anything.</p>
              <p>"Always allow" lets one agent skip the question for Projects or for files until you revoke it. Restoring a version and changes that remove content always ask.</p>
            </InfoTip>
          </div>
          {grants.length > 1 && <Button size="sm" variant="outline" onClick={() => void revoke()} disabled={busy}>Revoke all</Button>}
        </div>
        {grants.length === 0 ? (
          <p className="text-sm text-muted-foreground">Every change asks for your approval.</p>
        ) : (
          <ul className="divide-y rounded-md border">
            {grants.map(grant => (
              <li key={`${grant.client_name}:${grant.category}`} className="flex items-center justify-between gap-3 p-3">
                <div className="flex min-w-0 items-center gap-2 text-sm">
                  <ShieldCheck className="size-4 shrink-0 text-primary" aria-hidden />
                  <span className="truncate font-medium">{grant.client_label || grant.client_name}</span>
                  <Badge variant="secondary">Always allow: {CATEGORY_LABEL[grant.category]}</Badge>
                </div>
                <Button size="sm" variant="outline" onClick={() => void revoke(grant)} disabled={busy}>Revoke</Button>
              </li>
            ))}
          </ul>
        )}
      </div>
    </section>
  );
}

/** ERD-009: finished agent requests, 10 per page, newest first. */
export function McpRecentAgentChanges() {
  const [recent, setRecent] = React.useState<RecentChange[]>([]);
  const [page, setPage] = React.useState(1);
  const [hasMore, setHasMore] = React.useState(false);

  React.useEffect(() => {
    let active = true;
    apiFetch(`/api/mcp/local/recent-changes?page=${page}`)
      .then(response => (response.ok ? response.json() : {}))
      .catch(() => ({}))
      .then((body: any) => {
        if (!active) return;
        setRecent(Array.isArray(body.proposals) ? body.proposals : []);
        setHasMore(body.has_more === true);
      });
    return () => { active = false; };
  }, [page]);

  return (
    <section className="space-y-4">
      <div className="space-y-2">
        {recent.length === 0 ? (
          <p className="text-sm text-muted-foreground">No requests from AI agents yet.</p>
        ) : (
          <ul className="divide-y rounded-md border">
            {recent.map(change => (
              <li key={change.id} className="flex items-start justify-between gap-3 p-3 text-sm">
                <div className="min-w-0 space-y-0.5">
                  <p className="truncate">{change.summary}</p>
                  <p className="text-xs text-muted-foreground">
                    {change.client_name || 'AI agent'} · {when(change.created_at)}
                    {change.approved_by === 'always' ? ' · Always allow' : change.approved_by === 'user' ? ' · Allowed by you' : ''}
                  </p>
                </div>
                <Badge variant={change.status === 'applied' ? 'secondary' : change.status === 'failed' ? 'destructive' : 'outline'}>
                  {STATUS_LABEL[change.status]}
                </Badge>
              </li>
            ))}
          </ul>
        )}
        {(page > 1 || hasMore) && (
          <div className="flex items-center justify-end gap-2">
            <Button variant="outline" size="sm" onClick={() => setPage(current => current - 1)} disabled={page <= 1}>
              Previous
            </Button>
            <Button variant="outline" size="sm" onClick={() => setPage(current => current + 1)} disabled={!hasMore}>
              Next
            </Button>
          </div>
        )}
      </div>
    </section>
  );
}
