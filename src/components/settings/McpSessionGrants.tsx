import React from 'react';
import { ShieldCheck } from 'lucide-react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { apiFetch } from '@/lib/api';
import { InfoTip } from './InfoTip';

type Grant = { session_id: string; client_name: string | null; created_at: string; expires_at: string };

/** ERD-009: agent sessions the user allowed to change files without asking each time. */
export function McpSessionGrants() {
  const [grants, setGrants] = React.useState<Grant[]>([]);
  const [revoking, setRevoking] = React.useState(false);

  React.useEffect(() => {
    void apiFetch('/api/mcp/local/session-grants')
      .then(response => (response.ok ? response.json() : { grants: [] }))
      .then(body => setGrants(Array.isArray(body.grants) ? body.grants : []))
      .catch(() => setGrants([]));
  }, []);

  const revoke = async () => {
    setRevoking(true);
    try {
      const response = await apiFetch('/api/mcp/local/session-grants', { method: 'DELETE' });
      if (!response.ok) throw new Error();
      setGrants([]);
      toast.success('AI agents will ask again before every change.');
    } catch {
      toast.error('The session permissions could not be revoked.');
    } finally {
      setRevoking(false);
    }
  };

  return (
    <section className="space-y-2">
      <div className="flex items-center gap-1.5">
        <h3 className="text-sm font-semibold">Agent approvals</h3>
        <InfoTip label="About agent approvals">
          <p>An AI agent can create and edit Projects, Notes, Flowcharts, and ERDs only after you approve its request in this app. It cannot delete anything.</p>
          <p>"Allow for this session" lets one agent session change files without asking again until it ends. Creating a Project and restoring a version always ask.</p>
        </InfoTip>
      </div>
      {grants.length === 0 ? (
        <p className="text-sm text-muted-foreground">Every change asks for your approval.</p>
      ) : (
        <div className="flex items-center justify-between gap-3 rounded-md border p-3">
          <div className="flex min-w-0 items-center gap-2 text-sm">
            <ShieldCheck className="size-4 shrink-0 text-primary" aria-hidden />
            <span className="truncate">
              Allowed for this session: {grants.map(grant => grant.client_name || 'AI agent').join(', ')}
            </span>
          </div>
          <Button size="sm" variant="outline" onClick={() => void revoke()} disabled={revoking}>Revoke</Button>
        </div>
      )}
    </section>
  );
}
