import React from 'react';
import { Check, Copy, Globe2, Loader2, TerminalSquare } from 'lucide-react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { apiFetch } from '@/lib/api';
import { buildMcpClientConfigs, type McpRuntime } from '@/lib/mcp-client-config';
import { McpClientConnect } from './McpClientConnect';
import { McpAgentApprovals, McpRecentAgentChanges } from './McpAgentApprovals';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { InfoTip } from './InfoTip';

type WebMcpRuntime = {
  mode: 'web';
  transport: 'streamable-http';
  configured: boolean;
  url?: string;
  auth_provider?: 'local' | 'supabase';
  scopes?: string[];
};

type LocalMcpRuntime = McpRuntime & {
  mode?: 'desktop' | 'cli';
  transport?: 'stdio';
};

export function McpServerTab() {
  const [runtime, setRuntime] = React.useState<LocalMcpRuntime | WebMcpRuntime | null>(null);
  const [error, setError] = React.useState('');
  const [copied, setCopied] = React.useState('');
  const [activeClient, setActiveClient] = React.useState('claude-code');

  React.useEffect(() => {
    let cancelled = false;
    void apiFetch('/api/mcp/client-config')
      .then(async (response) => {
        const data = await response.json();
        if (!response.ok) throw new Error(data.error || 'Failed to load MCP configuration.');
        if (!cancelled) setRuntime(data);
      })
      .catch((cause) => {
        if (!cancelled) setError(cause instanceof Error ? cause.message : 'Failed to load MCP configuration.');
      });
    return () => { cancelled = true; };
  }, []);

  const copy = async (id: string, content: string) => {
    await navigator.clipboard.writeText(content);
    setCopied(id);
    toast.success('MCP configuration copied');
    window.setTimeout(() => setCopied(''), 1500);
  };

  if (error) {
    return (
      <div className="p-6">
        <h2 className="text-lg font-semibold">MCP Integration</h2>
        <p className="mt-4 rounded-lg border border-destructive/30 bg-destructive/5 p-4 text-sm text-destructive">{error}</p>
      </div>
    );
  }

  if (!runtime) {
    return <div className="flex h-full items-center justify-center"><Loader2 className="size-5 animate-spin text-muted-foreground" /></div>;
  }

  if (runtime.mode === 'web') {
    // ERD-009: local OAuth grants mcp:write, so agents can propose changes; Supabase Auth stays read-only.
    const canWrite = Boolean(runtime.configured && runtime.scopes?.includes('mcp:write'));
    const connection = runtime.configured && runtime.url ? (
      <div className="rounded-lg border bg-muted/30 px-4 py-3">
        <div className="flex items-center justify-between gap-3">
          <p className="text-[11px] font-medium uppercase tracking-wide text-muted-foreground">Public MCP URL (Streamable HTTP)</p>
          <Button variant="ghost" size="xs" onClick={() => void copy('public-url', runtime.url!)}>
            {copied === 'public-url' ? <Check /> : <Copy />}
            {copied === 'public-url' ? 'Copied' : 'Copy'}
          </Button>
        </div>
        <code className="mt-1 block break-all text-xs">{runtime.url}</code>
      </div>
    ) : (
      <p className="rounded-lg border border-amber-500/30 bg-amber-500/5 p-4 text-sm text-amber-700 dark:text-amber-300">
        Public MCP is not configured. Set MCP_PUBLIC_URL on the Web App server and restart it to publish the connection URL.
      </p>
    );
    return (
      <div className="space-y-5 p-4 md:p-6">
        <div className="flex items-center gap-1.5">
          <h2 className="flex items-center gap-2 text-lg font-semibold">
            <Globe2 className="size-5" />
            Public MCP Integration
          </h2>
          <InfoTip label="About Public MCP">
            <p>Detected mode: Web App. This page shows the MCP connection that matches this installation.</p>
            <p>
              Add the URL as a custom connector in Claude Web or Claude Desktop. Authentication uses OAuth and is scoped to your account.
              {canWrite
                ? ' An agent you allow to write can only propose changes; you approve each one here, or choose Always allow for that agent.'
                : ' Access is read-only.'}
            </p>
          </InfoTip>
        </div>

        {canWrite ? (
          <Tabs defaultValue="connect" className="gap-4">
            <TabsList>
              <TabsTrigger value="connect">Connect</TabsTrigger>
              <TabsTrigger value="approvals">Agent approvals</TabsTrigger>
              <TabsTrigger value="recent">Recent agent changes</TabsTrigger>
            </TabsList>
            <TabsContent value="connect">{connection}</TabsContent>
            <TabsContent value="approvals"><McpAgentApprovals /></TabsContent>
            <TabsContent value="recent"><McpRecentAgentChanges /></TabsContent>
          </Tabs>
        ) : connection}
      </div>
    );
  }

  const configs = buildMcpClientConfigs(runtime);
  const activeConfig = configs.find((config) => config.id === activeClient) || configs[0];

  return (
    <div className="space-y-5 p-4 md:p-6">
      <div className="flex items-center gap-1.5">
        <h2 className="flex items-center gap-2 text-lg font-semibold">
          <TerminalSquare className="size-5" />
          Connect AI Clients
        </h2>
        <InfoTip label="About local MCP">
          Detected mode: {runtime.mode === 'cli' ? 'CLI' : 'Desktop App'}. ERD Builder Pro runs as a local MCP server (STDIO) for AI clients on this computer, without opening another app window.
        </InfoTip>
      </div>

      <Tabs defaultValue="connect" className="gap-4">
        <TabsList>
          <TabsTrigger value="connect">Connect</TabsTrigger>
          <TabsTrigger value="approvals">Agent approvals</TabsTrigger>
          <TabsTrigger value="recent">Recent agent changes</TabsTrigger>
        </TabsList>
        <TabsContent value="connect" className="space-y-5">
          <McpClientConnect />

          <div className="flex items-center gap-1.5 border-t pt-5">
            <h3 className="text-sm font-semibold">Manual setup</h3>
            <InfoTip label="About manual setup">
              For other clients, or to set it up yourself. The launcher path stays the same when the app is moved or updated.
            </InfoTip>
          </div>

          <div className="rounded-lg border bg-muted/30 px-4 py-3">
            <p className="text-[11px] font-medium uppercase tracking-wide text-muted-foreground">MCP Server (STDIO) launcher</p>
            <code className="mt-1 block break-all text-xs">{runtime.command}</code>
          </div>

          <div role="tablist" aria-label="MCP client" className="flex w-full flex-wrap gap-1 rounded-lg border bg-muted p-1">
            {configs.map((config) => {
              const isActive = config.id === activeConfig.id;
              return (
                <Button
                  key={config.id}
                  type="button"
                  size="sm"
                  variant={isActive ? 'default' : 'ghost'}
                  role="tab"
                  aria-selected={isActive}
                  onClick={() => setActiveClient(config.id)}
                  className="flex-1 text-xs"
                >
                  {config.label}
                </Button>
              );
            })}
          </div>

          <div role="tabpanel" aria-label={activeConfig.label} className="pt-2">
            <div className="overflow-hidden rounded-lg border bg-muted/40">
              <div className="flex items-center justify-between border-b px-3 py-2">
                <span className="flex items-center gap-1 text-[10px] font-medium uppercase tracking-wider text-muted-foreground">
                  {activeConfig.language}
                  <InfoTip label={`How to use the ${activeConfig.label} setup`}>{activeConfig.description}</InfoTip>
                </span>
                <Button variant="ghost" size="xs" onClick={() => void copy(activeConfig.id, activeConfig.content)}>
                  {copied === activeConfig.id ? <Check /> : <Copy />}
                  {copied === activeConfig.id ? 'Copied' : 'Copy'}
                </Button>
              </div>
              <pre className="max-h-72 overflow-auto whitespace-pre p-4 text-xs leading-relaxed"><code>{activeConfig.content}</code></pre>
            </div>
          </div>
        </TabsContent>
        <TabsContent value="approvals">
          <McpAgentApprovals />
        </TabsContent>
        <TabsContent value="recent">
          <McpRecentAgentChanges />
        </TabsContent>
      </Tabs>
    </div>
  );
}
