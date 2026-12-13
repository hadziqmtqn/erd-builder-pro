import React from 'react';
import { CheckCircle2, Loader2, PlugZap } from 'lucide-react';
import { toast } from 'sonner';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { apiFetch } from '@/lib/api';
import { InfoTip } from './InfoTip';

type ClientStatus = 'connected' | 'outdated' | 'not_connected' | 'not_installed' | 'unmanaged';
type ClientState = { id: string; label: string; status: ClientStatus; detail?: string };

const STATUS_TEXT: Record<ClientStatus, string> = {
  connected: 'Connected',
  outdated: 'Needs repair',
  not_connected: 'Not connected',
  not_installed: 'Not found on this computer',
  unmanaged: 'Set up by hand',
};

const STATUS_HINT: Partial<Record<ClientStatus, string>> = {
  outdated: 'It points to another copy of ERD Builder Pro or an old location.',
  unmanaged: 'Its config defines this server in a form the app does not edit. Use the manual setup below.',
};

async function request<T>(url: string, init?: RequestInit): Promise<T> {
  const response = await apiFetch(url, init);
  const data = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(data.error || 'Request failed.');
  return data as T;
}

/** One-click registration of the local MCP server with AI clients on this computer (ERD-008). */
export function McpClientConnect() {
  const [clients, setClients] = React.useState<ClientState[] | null>(null);
  const [error, setError] = React.useState('');
  const [busy, setBusy] = React.useState('');
  const [testResult, setTestResult] = React.useState<{ ok: boolean; text: string } | null>(null);

  React.useEffect(() => {
    let cancelled = false;
    request<{ clients: ClientState[] }>('/api/mcp/local/clients')
      .then((data) => { if (!cancelled) setClients(data.clients); })
      .catch((cause) => { if (!cancelled) setError(cause instanceof Error ? cause.message : 'Failed to load AI clients.'); });
    return () => { cancelled = true; };
  }, []);

  const change = async (client: ClientState, action: 'connect' | 'disconnect') => {
    setBusy(`${client.id}:${action}`);
    try {
      const data = await request<{ clients: ClientState[] }>(`/api/mcp/local/clients/${client.id}/${action}`, { method: 'POST' });
      setClients(data.clients);
      toast.success(action === 'connect'
        ? `${client.label} is connected. Restart it to load ERD Builder Pro.`
        : `${client.label} no longer uses ERD Builder Pro.`);
    } catch (cause) {
      toast.error(cause instanceof Error ? cause.message : 'The AI client could not be updated.');
    } finally {
      setBusy('');
    }
  };

  const test = async () => {
    setBusy('test');
    setTestResult(null);
    try {
      const data = await request<{ tools: number; server?: string }>('/api/mcp/local/test', { method: 'POST' });
      setTestResult({ ok: true, text: `The MCP server started and offers ${data.tools} tools.` });
    } catch (cause) {
      setTestResult({ ok: false, text: cause instanceof Error ? cause.message : 'The MCP server could not start.' });
    } finally {
      setBusy('');
    }
  };

  return (
    <section aria-labelledby="mcp-connect-heading" className="space-y-3">
      <div className="flex items-center gap-1.5">
        <h3 id="mcp-connect-heading" className="flex items-center gap-2 text-sm font-semibold">
          <PlugZap className="size-4" />
          One-click connect
        </h3>
        <InfoTip label="About one-click connect">
          <p>Adds ERD Builder Pro to an AI client on this computer. Restart the client afterwards, or run /mcp in Claude Code.</p>
          <p>A connected agent can read your projects, Notes, Flowcharts, and ERDs, add to a Note or restore an older version after you confirm, and run read-only queries on your saved database connections.</p>
          <p>ChatGPT only connects to remote MCP servers, so it cannot use this local server. Use Codex here, or the Public MCP URL of ERD Builder Pro Web.</p>
        </InfoTip>
      </div>

      {error ? (
        <p className="rounded-lg border border-destructive/30 bg-destructive/5 p-3 text-sm text-destructive">{error}</p>
      ) : !clients ? (
        <div className="flex h-16 items-center justify-center"><Loader2 className="size-4 animate-spin text-muted-foreground" /></div>
      ) : (
        <ul className="divide-y rounded-lg border">
          {clients.map((client) => {
            const canConnect = client.status === 'not_connected' || client.status === 'outdated';
            const canDisconnect = client.status === 'connected' || client.status === 'outdated';
            return (
              <li key={client.id} className="flex flex-wrap items-center justify-between gap-3 px-3 py-2.5">
                <div className="min-w-0">
                  <div className="flex items-center gap-2">
                    <span className="text-sm font-medium">{client.label}</span>
                    <Badge variant={client.status === 'connected' ? 'secondary' : client.status === 'outdated' ? 'destructive' : 'outline'}>
                      {STATUS_TEXT[client.status]}
                    </Badge>
                    {(client.detail || STATUS_HINT[client.status]) && (
                      <InfoTip label={`Why ${client.label} shows ${STATUS_TEXT[client.status]}`}>{client.detail || STATUS_HINT[client.status]}</InfoTip>
                    )}
                  </div>
                </div>
                <div className="flex gap-1.5">
                  {canDisconnect && (
                    <Button variant="ghost" size="sm" disabled={Boolean(busy)} onClick={() => void change(client, 'disconnect')}>
                      {busy === `${client.id}:disconnect` && <Loader2 className="animate-spin" />}
                      Disconnect
                    </Button>
                  )}
                  {canConnect && (
                    <Button size="sm" disabled={Boolean(busy)} onClick={() => void change(client, 'connect')}>
                      {busy === `${client.id}:connect` && <Loader2 className="animate-spin" />}
                      {client.status === 'outdated' ? 'Repair' : 'Connect'}
                    </Button>
                  )}
                </div>
              </li>
            );
          })}
        </ul>
      )}

      <div className="flex flex-wrap items-center gap-3">
        <Button variant="outline" size="sm" disabled={Boolean(busy)} onClick={() => void test()}>
          {busy === 'test' ? <Loader2 className="animate-spin" /> : <CheckCircle2 />}
          Test connection
        </Button>
        {testResult && (
          <p role="status" className={`text-xs ${testResult.ok ? 'text-muted-foreground' : 'text-destructive'}`}>{testResult.text}</p>
        )}
      </div>
    </section>
  );
}
