import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { beforeAll, describe, expect, it } from 'vitest';
import { checkRepositorySchema } from './schema-check';
import { loadDbmlCore } from '../../src/lib/dbml-core.js';

// The parser is ~15 MB; loading it in parallel test workers can exceed the 10 s hook default.
beforeAll(() => loadDbmlCore(), 60_000);

describe('repository schema check', () => {
  it('validates one source and requires an explicit choice for multiple sources', async () => {
    const root = mkdtempSync(path.join(tmpdir(), 'erdbpro-schema-check-'));
    execFileSync('git', ['init', '-q', root]);
    execFileSync('git', ['-C', root, 'config', 'user.email', 'test@example.com']);
    execFileSync('git', ['-C', root, 'config', 'user.name', 'Test']);
    writeFileSync(path.join(root, 'schema.dbml'), 'Table users {\n  id integer [pk]\n}\n');
    execFileSync('git', ['-C', root, 'add', '.']);
    execFileSync('git', ['-C', root, 'commit', '-qm', 'schema']);

    await expect(checkRepositorySchema({ repositoryPath: root })).resolves.toMatchObject({ tables: 1, relations: 0, source: { id: 'dbml:schema.dbml' } });

    writeFileSync(path.join(root, 'other.dbml'), 'Table posts {\n  id integer [pk]\n}\n');
    await expect(checkRepositorySchema({ repositoryPath: root })).rejects.toThrow('Multiple schema sources found');
    await expect(checkRepositorySchema({ repositoryPath: root, sourceId: 'dbml:other.dbml' })).resolves.toMatchObject({ tables: 1 });
  }, 30_000); // git subprocesses and DBML parsing exceed 5 s under parallel CI load

  it('checks a Laravel project with one migration (BUG-177)', async () => {
    const root = mkdtempSync(path.join(tmpdir(), 'erdbpro-schema-check-'));
    execFileSync('git', ['init', '-q', root]);
    mkdirSync(path.join(root, 'database/migrations'), { recursive: true });
    writeFileSync(path.join(root, 'database/migrations/001_create_posts.php'), `<?php return new class extends Migration { public function up(): void {
      Schema::create('users', static function (Blueprint $table) { $table->id(); });
      Schema::create('posts', static function (Blueprint $table) { $table->id(); $table->foreignId('user_id')->constrained(); });
    } };`);
    execFileSync('git', ['-C', root, 'add', '.']);
    execFileSync('git', ['-C', root, '-c', 'user.email=test@example.com', '-c', 'user.name=Test', 'commit', '-qm', 'schema']);

    await expect(checkRepositorySchema({ repositoryPath: root })).resolves.toMatchObject({ tables: 2, relations: 1, warnings: [] });
  }, 30_000);
});
