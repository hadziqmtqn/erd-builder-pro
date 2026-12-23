import { execFileSync } from 'node:child_process';
import { copyFileSync, mkdtempSync, readdirSync, readFileSync, rmSync, symlinkSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { build } from 'esbuild';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

// Vercel compiles api/ and everything it imports file by file and runs the result in plain Node, so a "@/" alias or a
// missing ".js" extension crashes every API route there. Vite, tsx and esbuild accept both and hide the mistake (#591).
const root = fileURLToPath(new URL('../../', import.meta.url));
const out = mkdtempSync(path.join(tmpdir(), 'erdbpro-vercel-'));

const sources = ['api', 'server', 'shared', 'src'].flatMap((dir) =>
  readdirSync(path.join(root, dir), { recursive: true, encoding: 'utf8' })
    .filter((file) => /\.tsx?$/.test(file) && !/\.(test|d)\.tsx?$/.test(file))
    .map((file) => path.join(dir, file)));
const compiledServer = () => sources
  .filter((file) => file.startsWith('server'))
  .map((file) => path.join(out, file.replace(/\.tsx?$/, '.js')))
  .map((file) => ({ file, code: readFileSync(file, 'utf8') }));

beforeAll(async () => {
  await build({ absWorkingDir: root, entryPoints: sources, outdir: out, outbase: root, format: 'esm', logLevel: 'error' });
  copyFileSync(path.join(root, 'package.json'), path.join(out, 'package.json'));
  symlinkSync(path.join(root, 'node_modules'), path.join(out, 'node_modules'), 'junction');
}, 60_000);

afterAll(() => rmSync(out, { recursive: true, force: true }));

describe('Vercel API functions', () => {
  it('load in plain Node, including modules the server imports on demand', () => {
    const onDemand = compiledServer().flatMap(({ file, code }) =>
      [...code.matchAll(/\bimport\("(\.[^"]+)"\)/g)].map((match) => path.resolve(path.dirname(file), match[1])));
    const modules = [path.join(out, 'api/index.js'), path.join(out, 'api/ai-proxy.js'), ...new Set(onDemand)];
    const script = `for (const url of ${JSON.stringify(modules.map((file) => pathToFileURL(file).href))}) await import(url);
      console.log('loaded'); process.exit(0);`;

    // The closed port and the empty working directory keep the child away from any real database, .env or log file.
    const output = execFileSync(process.execPath, ['--input-type=module', '-e', script], {
      cwd: out,
      encoding: 'utf8',
      env: {
        PATH: process.env.PATH,
        HOME: out,
        NODE_ENV: 'production',
        VERCEL: '1',
        DATABASE_URL: 'postgresql://test:test@127.0.0.1:1/test',
        SUPABASE_URL: 'http://127.0.0.1:1',
        SUPABASE_ANON_KEY: 'test',
      },
    });
    expect(output).toContain('loaded');
  }, 60_000);

  it('name every required package literally, so the Vercel file tracer ships it', () => {
    // esbuild renames a local `const require = createRequire(...)` to require2.
    const dynamicRequires = compiledServer()
      .filter(({ code }) => /\brequire\d*\((?!["'])/.test(code))
      .map(({ file }) => path.relative(out, file));
    expect(dynamicRequires).toEqual([]);
  });
});
