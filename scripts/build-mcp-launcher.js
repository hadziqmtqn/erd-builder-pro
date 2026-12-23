import { mkdirSync, readFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import path from 'node:path';

const isWindows = process.platform === 'win32';
const outputDir = path.resolve('dist-server/bin');
const output = path.join(outputDir, isWindows ? 'erdbpro-mcp.exe' : 'erdbpro-mcp');
mkdirSync(outputDir, { recursive: true });

const args = ['--edition', '2021', '-O', 'src-tauri/mcp-launcher.rs', '-o', output];
// BUG-140: a clean Windows has no Visual C++ runtime, so the launcher must carry its own copy.
if (isWindows) args.push('-C', 'target-feature=+crt-static');
if (process.env.TAURI_ENV_TARGET_TRIPLE) args.push('--target', process.env.TAURI_ENV_TARGET_TRIPLE);
const result = spawnSync('rustc', args, {
  stdio: 'inherit',
});
if (result.error) throw result.error;
if (result.status !== 0) process.exit(result.status ?? 1);
// Starting the launcher in CI would not catch this: the runners have the runtime installed.
if (isWindows && /vcruntime\d+\w*\.dll/i.test(readFileSync(output, 'latin1'))) {
  console.error('BUILD FAIL: the MCP launcher needs the Visual C++ runtime DLL (BUG-140)');
  process.exit(1);
}
console.log(`MCP launcher: ${output}`);
