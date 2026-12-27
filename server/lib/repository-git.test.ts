import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync, mkdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { discoverRepositorySources, inspectRepository, readRepositorySource } from './repository-git';

function createRepository(files: Record<string, string>) {
  const root = mkdtempSync(path.join(tmpdir(), 'erdbpro-repository-'));
  const git = (...args: string[]) => execFileSync('git', ['-C', root, '-c', 'user.email=test@example.com', '-c', 'user.name=Test', ...args]);
  git('init', '-q');
  for (const [name, content] of Object.entries(files)) {
    mkdirSync(path.dirname(path.join(root, name)), { recursive: true });
    writeFileSync(path.join(root, name), content);
  }
  git('add', '.');
  git('commit', '-qm', 'initial');
  return root;
}

describe('repository Git schema reader', () => {
  it('discovers supported sources and reads another commit without checkout', async () => {
    const root = mkdtempSync(path.join(tmpdir(), 'erdbpro-repository-'));
    execFileSync('git', ['init', '-q', root]);
    execFileSync('git', ['-C', root, 'config', 'user.email', 'test@example.com']);
    execFileSync('git', ['-C', root, 'config', 'user.name', 'Test']);
    writeFileSync(path.join(root, 'schema.dbml'), 'Table users { id integer [pk] }');
    mkdirSync(path.join(root, 'database', 'migrations'), { recursive: true });
    writeFileSync(path.join(root, 'database', 'migrations', '001_users.php'), '<?php');
    execFileSync('git', ['-C', root, 'add', '.']);
    execFileSync('git', ['-C', root, 'commit', '-qm', 'initial']);
    const firstCommit = execFileSync('git', ['-C', root, 'rev-parse', 'HEAD'], { encoding: 'utf8' }).trim();
    writeFileSync(path.join(root, 'schema.dbml'), 'Table users { id integer [pk]\nemail varchar }');

    const inspected = await inspectRepository(root, 'WORKTREE');
    expect(inspected.sources.map(source => source.id)).toEqual(expect.arrayContaining(['dbml:schema.dbml', 'laravel:database/migrations']));
    const old = await readRepositorySource(root, firstCommit, 'dbml:schema.dbml');
    expect(old.files[0].content).not.toContain('email');
    expect(execFileSync('git', ['-C', root, 'rev-parse', 'HEAD'], { encoding: 'utf8' }).trim()).toBe(firstCommit);
  }, 30_000); // git subprocesses exceed 5 s under parallel CI load

  it.each([
    ['laravel:database/migrations', 'database/migrations/001_users.php'],
    ['sql:prisma/migrations', 'prisma/migrations/001/migration.sql'],
  ])('reads the source %s that holds one migration (BUG-177)', async (id, file) => {
    const root = createRepository({ [file]: '-- one', 'readme.md': 'text' });

    for (const ref of ['WORKTREE', 'HEAD']) {
      expect((await readRepositorySource(root, ref, id)).files).toEqual([{ path: file, content: '-- one' }]);
    }
  }, 30_000);

  it('leaves out a migration that is deleted but not staged (BUG-177)', async () => {
    const root = createRepository({ 'database/migrations/001_users.php': 'one', 'database/migrations/002_posts.php': 'two', 'schema.dbml': 'Table users { id integer [pk] }' });
    rmSync(path.join(root, 'database/migrations/002_posts.php'));
    rmSync(path.join(root, 'schema.dbml'));

    expect((await inspectRepository(root)).sources).toEqual([expect.objectContaining({ id: 'laravel:database/migrations', fileCount: 1 })]);
    expect((await readRepositorySource(root, 'WORKTREE', 'laravel:database/migrations')).files).toEqual([{ path: 'database/migrations/001_users.php', content: 'one' }]);
    expect((await readRepositorySource(root, 'HEAD', 'laravel:database/migrations')).files).toHaveLength(2);
  }, 30_000);

  it('groups SQL migration directories', () => {
    expect(discoverRepositorySources(['prisma/migrations/001/migration.sql', 'prisma/migrations/002/migration.sql'])).toContainEqual(expect.objectContaining({ id: 'sql:prisma/migrations', fileCount: 2 }));
  });
});
