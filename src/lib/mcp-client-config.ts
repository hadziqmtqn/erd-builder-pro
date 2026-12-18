export type McpRuntime = {
  command: string;
  args: string[];
  platform: string;
  /** Name the clients register the server under; a development build uses its own. */
  server_name?: string;
};

export type McpClientConfig = {
  id: string;
  label: string;
  description: string;
  language: 'json' | 'bash' | 'text';
  content: string;
};

const json = (value: unknown) => JSON.stringify(value, null, 2);

function shellArg(value: string, windows: boolean) {
  if (!/[\s"']/.test(value)) return value;
  return windows
    ? `"${value.replace(/"/g, '\\"')}"`
    : `'${value.replace(/'/g, `'\\''`)}'`;
}

export function buildMcpClientConfigs(runtime: McpRuntime): McpClientConfig[] {
  const name = runtime.server_name || 'erdbpro';
  const windows = runtime.platform === 'win32';
  const server = { command: runtime.command, ...(runtime.args.length ? { args: runtime.args } : {}) };
  const shellArgs = runtime.args.map((arg) => shellArg(arg, windows)).join(' ');
  const cliCommand = (...prefix: string[]) => [...prefix, '--', runtime.command, ...runtime.args]
    .map((part) => shellArg(part, windows))
    .join(' ');

  return [
    {
      id: 'claude-code',
      label: 'Claude Code',
      description: 'Run once in a terminal to register the local MCP server for every project.',
      language: 'bash',
      content: cliCommand('claude', 'mcp', 'add', '--scope', 'user', name),
    },
    {
      id: 'jetbrains',
      label: 'JetBrains AI',
      description: 'Paste into the MCP server JSON configuration.',
      language: 'json',
      content: json({ mcpServers: { [name]: server } }),
    },
    {
      id: 'vscode',
      label: 'VS Code',
      description: 'Save as .vscode/mcp.json or paste into the MCP configuration.',
      language: 'json',
      content: json({ servers: { [name]: { type: 'stdio', ...server } } }),
    },
    {
      id: 'codex',
      label: 'Codex',
      description: 'Run once in a terminal to register the local MCP server.',
      language: 'bash',
      content: cliCommand('codex', 'mcp', 'add', name),
    },
    {
      id: 'hermes',
      label: 'Hermes Agent',
      description: 'Enter these values in Add MCP Server. Leave Environment empty.',
      language: 'text',
      content: `Name: ${name}\nTransport: stdio\nCommand: ${runtime.command}\nArgs: ${shellArgs || '(leave empty)'}\nEnvironment: (leave empty)`,
    },
    {
      id: 'generic',
      label: 'Generic MCP (STDIO)',
      description: 'Use for clients that accept a standard STDIO command definition.',
      language: 'json',
      content: json({ transport: 'stdio', ...server }),
    },
  ];
}
