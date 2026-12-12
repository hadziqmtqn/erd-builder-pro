import { describe, expect, it } from 'vitest';
import { buildMcpClientConfigs } from '../mcp-client-config';

describe('buildMcpClientConfigs', () => {
  it('uses the supplied runtime command in every client format', () => {
    const configs = buildMcpClientConfigs({
      command: '/Applications/ERD Builder Pro.app/Contents/Resources/bin/erdbpro-mcp',
      args: [],
      platform: 'darwin',
    });

    expect(configs).toHaveLength(6);
    expect(configs.every((config) => config.content.includes('/Applications/ERD Builder Pro.app/Contents/Resources/bin/erdbpro-mcp'))).toBe(true);
    expect(configs.find((config) => config.id === 'codex')?.content).toContain("'/Applications/ERD Builder Pro.app/Contents/Resources/bin/erdbpro-mcp'");
    expect(configs.find((config) => config.id === 'jetbrains')?.content).not.toContain('"args"');
    expect(configs.find((config) => config.id === 'claude-code')?.content)
      .toBe("claude mcp add --scope user erdbpro -- '/Applications/ERD Builder Pro.app/Contents/Resources/bin/erdbpro-mcp'");
  });

  it('registers a development build under its own name', () => {
    const configs = buildMcpClientConfigs({ command: '/home/u/.erdbpro/bin/erdbpro-dev-mcp', args: [], platform: 'linux', server_name: 'erdbpro-dev' });
    expect(configs.find((config) => config.id === 'codex')?.content).toBe('codex mcp add erdbpro-dev -- /home/u/.erdbpro/bin/erdbpro-dev-mcp');
    expect(configs.find((config) => config.id === 'vscode')?.content).toContain('"erdbpro-dev"');
    expect(configs.find((config) => config.id === 'hermes')?.content).toContain('Name: erdbpro-dev');
  });

  it('includes CLI arguments when the runtime needs them', () => {
    const configs = buildMcpClientConfigs({
      command: 'C:\\Program Files\\nodejs\\node.exe',
      args: ['C:\\Users\\me\\erdbpro.js', 'mcp'],
      platform: 'win32',
    });

    expect(configs.find((config) => config.id === 'vscode')?.content).toContain('erdbpro.js');
    expect(configs.find((config) => config.id === 'codex')?.content).toContain('"C:\\Program Files\\nodejs\\node.exe"');
  });
});
