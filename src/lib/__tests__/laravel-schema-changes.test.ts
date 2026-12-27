import { beforeAll, describe, expect, it } from 'vitest';
import { loadDbmlCore } from '@/lib/dbml-core';
import { parseRepositorySchema } from '../repository-schema';

// The parser is ~15 MB; loading it in parallel test workers can exceed the 10 s hook default.
beforeAll(() => loadDbmlCore(), 60_000);

const blueprint = (method: string, table: string, calls: string[]) =>
  `Schema::${method}('${table}', function (Blueprint $table) { ${calls.map(call => `$table->${call};`).join(' ')} });`;
const create = (table: string, ...calls: string[]) => blueprint('create', table, calls);
const alter = (table: string, ...calls: string[]) => blueprint('table', table, calls);

/** Reads one migration per argument, as the Repository panel and `erdbpro schema check` do. */
function migrate(...migrations: string[]) {
  const { nodes, edges, dbml, warnings } = parseRepositorySchema('laravel', migrations.map((up, index) => ({
    path: `database/migrations/00${index + 1}.php`,
    content: `<?php return new class extends Migration { public function up(): void { ${up} } };`,
  })));
  const tables = Object.fromEntries(nodes.map(({ data }) => {
    const names = (ids: string[] = []) => ids.map(id => data.columns.find(column => column.id === id)?.name).join(', ');
    return [data.name, {
      columns: data.columns.map(column => column.name),
      key: data.columns.filter(column => column.is_pk).map(column => column.name),
      indexes: [
        ...data.columns.filter(column => column.is_unique).map(column => `unique column ${column.name}`),
        ...(data.indexes || []).map(index => `${index.is_unique ? 'unique' : 'index'} (${names(index.column_ids)})`),
      ],
    }];
  }));
  const foreignKeys = [...dbml.matchAll(/^Ref: (.+?)(?: \[.*)?$/gm)].map(match => match[1].replaceAll('"', ''));
  expect(edges).toHaveLength(foreignKeys.length);
  return { tables, foreignKeys, warnings };
}

describe('Laravel migrations that change a table (BUG-172)', () => {
  const users = create('users', 'id()', "string('email')->unique()", "string('phone')->unique('one_phone')", "string('status')",
    "unique(['email', 'status'])", "index('status')", "index(['phone', 'email'], 'by_phone')");
  const usersIndexes = ['unique column email', 'unique column phone', 'unique (email, status)', 'index (status)', 'index (phone, email)'];

  it.each([
    ['alone', []],
    ['after dropUnique() with the columns', ["dropUnique(['email', 'status'])"]],
    ['after dropUnique() with the name', ["dropUnique('users_email_status_unique')"]],
  ])('removes every index on a dropped column, %s', (_when, before) => {
    const { tables, warnings } = migrate(users, alter('users', ...before, "dropColumn('status')"));

    expect(tables.users.columns).toEqual(['id', 'email', 'phone']);
    expect(tables.users.indexes).toEqual(['unique column email', 'unique column phone', 'index (phone, email)']);
    expect(warnings).toEqual([]);
  });

  it('removes the indexes on every column of a list, and gives a column that is added again none of them', () => {
    const { tables } = migrate(users, alter('users', "dropColumn(['status', 'phone'])", "string('status')"));

    expect(tables.users).toEqual({ columns: ['id', 'email', 'status'], key: ['id'], indexes: ['unique column email'] });
  });

  it.each([
    ["dropUnique(['email', 'status'])", 'unique (email, status)'],
    ["dropUnique('users_email_status_unique')", 'unique (email, status)'],
    ["dropUnique(['email'])", 'unique column email'],
    ["dropUnique('users_email_unique')", 'unique column email'],
    ["dropUnique('one_phone')", 'unique column phone'],
    ["dropIndex(['status'])", 'index (status)'],
    ["dropIndex('users_status_index')", 'index (status)'],
    ["dropIndex('by_phone')", 'index (phone, email)'],
  ])('%s removes only that index', (call, dropped) => {
    const { tables, warnings } = migrate(users, alter('users', call));

    expect(tables.users.indexes).toEqual(usersIndexes.filter(index => index !== dropped));
    expect(tables.users.columns).toEqual(['id', 'email', 'phone', 'status']);
    expect(warnings).toEqual([]);
  });

  it('knows the names Laravel makes from other tables and columns', () => {
    const { tables } = migrate(
      create('app.user-logs', 'id()', "string('userId')", "string('ip')", "index(['userId', 'ip'])", "unique('ip')"),
      alter('app.user-logs', "dropIndex('app_user_logs_userid_ip_index')", "dropUnique('app_user_logs_ip_unique')"),
    );

    expect(Object.values(tables)[0].indexes).toEqual([]);
  });

  it('finds an index by its first name after its column and its table are renamed', () => {
    const { tables, warnings } = migrate(
      users,
      alter('users', "renameColumn('status', 'state')"),
      "Schema::rename('users', 'members');",
      alter('members', "dropUnique('users_email_status_unique')", "dropUnique('users_email_unique')", "dropIndex('users_status_index')"),
    );

    expect(tables.members.indexes).toEqual(['unique column phone', 'index (phone, email)']);
    expect(warnings).toEqual([]);
  });

  it.each(['dropPrimary()', "dropPrimary('members_team_id_user_id_primary')", "dropPrimary(['team_id', 'user_id'])"])('%s removes the primary key', call => {
    const members = create('members', "string('code')", "foreignId('team_id')", "foreignId('user_id')", "primary(['team_id', 'user_id'])");

    expect(migrate(members, alter('members', call)).tables.members.key).toEqual([]);
    expect(migrate(members, alter('members', call, "primary('code')")).tables.members.key).toEqual(['code']);
  });

  it('gives a renamed column its new name in indexes and in every foreign key', () => {
    const { tables, foreignKeys, warnings } = migrate(
      users,
      create('files', 'id()', "morphs('owner')", "foreignId('parent_id')->constrained('files')", "foreignId('user_id')->constrained()"),
      alter('users', "renameColumn('id', 'user_id')", "renameColumn('status', 'state')"),
      alter('files', "renameColumn('owner_id', 'holder_id')", "renameColumn('id', 'file_id')", "renameColumn('user_id', 'author_id')"),
    );

    expect(tables.users.columns).toEqual(['user_id', 'email', 'phone', 'state']);
    expect(tables.users.indexes).toEqual(['unique column email', 'unique column phone', 'unique (email, state)', 'index (state)', 'index (phone, email)']);
    expect(tables.files.indexes).toEqual(['index (owner_type, holder_id)']);
    expect(foreignKeys).toEqual(['files.parent_id > files.file_id', 'files.author_id > users.user_id']);
    expect(warnings).toEqual([]);
  });

  it.each([
    ['the columns', "foreignId('user_id')->constrained()", "dropForeign(['user_id'])"],
    ['the name Laravel makes', "foreignId('user_id')->constrained()", "dropForeign('posts_user_id_foreign')"],
    ['the name from constrained()', "foreignId('user_id')->constrained('users', 'id', 'fk_author')", "dropForeign('fk_author')"],
    ['the name from references()', "foreignId('user_id')->references('id', 'fk_author')->on('users')", "dropForeign('fk_author')"],
    ['the name from foreign()', "foreign('user_id', 'fk_author')->references('id')->on('users')", "dropForeign('fk_author')"],
  ])('dropForeign() with %s removes only that foreign key', (_what, foreign, drop) => {
    const posts = create('posts', 'id()', "unsignedBigInteger('user_id')", "foreignId('editor_id')->constrained('users')", foreign);

    expect(migrate(users, posts).foreignKeys).toEqual(['posts.editor_id > users.id', 'posts.user_id > users.id']);
    expect(migrate(users, posts, alter('posts', drop))).toMatchObject({ foreignKeys: ['posts.editor_id > users.id'], warnings: [] });
  });

  it.each([
    ['table', "Schema::dropIfExists('users');", ['posts']],
    ['column', alter('users', "dropColumn('uuid')"), ['posts', 'users']],
  ])('lets the %s go that a dropped foreign key pointed to', (_what, drop, left) => {
    const { tables, foreignKeys, warnings } = migrate(
      create('users', 'id()', 'uuid()->unique()'),
      create('posts', 'id()', "foreignUuid('user_uuid')->references('uuid')->on('users')"),
      alter('posts', "dropForeign(['user_uuid'])"),
      drop,
    );

    expect(Object.keys(tables).sort()).toEqual(left);
    expect({ foreignKeys, warnings }).toEqual({ foreignKeys: [], warnings: [] });
  });

  it('ignores the calls in comments, and reads what stands around them', () => {
    const { tables, warnings } = migrate(users, `// The user's indexes
      Schema::table('users', function (Blueprint $table) {
        // $table->dropUnique(['email', 'status']); it's still used
        # $table->dropIndex('by_phone');
        /* $table->dropColumn('email'); */
        $table->string('site')->default('https://example.com/#top');
        $table->dropUnique([
          'email', // the "users_email_unique" index
        ]);
      });`);

    expect(tables.users.columns).toEqual(['id', 'email', 'phone', 'status', 'site']);
    expect(tables.users.indexes).toEqual(usersIndexes.filter(index => index !== 'unique column email'));
    expect(warnings).toEqual([]);
  });

  it('says nothing about an index it never listed', () => {
    const { tables, warnings } = migrate(
      create('users', 'id()', "string('status')->index()"),
      alter('users', "dropIndex(['status'])", "dropColumn('status')"),
    );

    expect(tables.users.columns).toEqual(['id']);
    expect(warnings).toEqual([]);
  });

  it.each(['dropUnique($name)', "dropUnique([$column, 'email'])", 'dropIndex($name)', 'dropForeign([$column])', 'dropColumn($columns)', "renameColumn('status', $name)", "renameColumn($name, 'status')"])('changes nothing and warns for a name it cannot read: %s', call => {
    const team = create('teams', 'id()');
    const owned = users.replace('$table->id();', "$table->id(); $table->foreignId('team_id')->constrained();");
    const before = migrate(team, owned);

    expect(migrate(team, owned, alter('users', call))).toEqual({
      ...before,
      warnings: [`database/migrations/003.php: dynamic name in $table->${call.split('(')[0].toLowerCase()}() cannot be evaluated; skipped`],
    });
  });
});

describe('Laravel migrations with a column or table that cannot be read (BUG-172)', () => {
  it('leaves out an index on an unknown column and keeps the rest', () => {
    const { tables, warnings } = migrate(
      create('users', 'id()', "string('email')"),
      create('members', 'id()', 'foreignIdFor(User::class)', "string('role')", "unique(['user_id', 'role'])", "index('role')"),
      `DB::statement('ALTER TABLE users ADD active_email VARCHAR(255) GENERATED ALWAYS AS (email) STORED'); ${alter('users', "unique('active_email')")}`,
    );

    expect(tables).toEqual({
      users: { columns: ['id', 'email'], key: ['id'], indexes: [] },
      members: { columns: ['id', 'role'], key: ['id'], indexes: ['index (role)'] },
    });
    expect(warnings).toEqual([
      'database/migrations/002.php: unsupported $table->foreignidfor()',
      'users: index (active_email) was left out because of the unknown column "active_email"',
      'members: index (user_id, role) was left out because of the unknown column "user_id"',
    ]);
  });

  it('leaves out a foreign key from or to an unknown column or table and keeps the rest', () => {
    const { tables, foreignKeys, warnings } = migrate(
      create('users', 'id()'),
      "Schema::create($tableNames['roles'], function (Blueprint $table) { $table->id(); });",
      create('posts', 'id()', "foreignId('user_id')->constrained()", "foreignId('role_id')->constrained()", "foreignUuid('user_uuid')->references('uuid')->on('users')",
        'foreignIdFor(Team::class)', "foreign('team_id')->references('id')->on('users')"),
    );

    expect(tables.posts.columns).toEqual(['id', 'user_id', 'role_id', 'user_uuid']);
    expect(foreignKeys).toEqual(['posts.user_id > users.id']);
    expect(warnings).toEqual([
      'database/migrations/003.php: unsupported $table->foreignidfor()',
      'posts: foreign key (role_id) was left out because of the unknown table "roles"',
      'posts: foreign key (user_uuid) was left out because of the unknown column "users.uuid"',
      'posts: foreign key (team_id) was left out because of the unknown column "team_id"',
    ]);
  });

  it('leaves out a table without a single known column, and the foreign keys to it', () => {
    const { tables, foreignKeys, warnings } = migrate(
      create('role_user', 'foreignIdFor(User::class)', "primary('user_id')"),
      create('grants', 'id()', "foreignId('role_user_id')->constrained('role_user', 'user_id')"),
    );

    expect(Object.keys(tables)).toEqual(['grants']);
    expect(foreignKeys).toEqual([]);
    expect(warnings).toEqual([
      'database/migrations/001.php: unsupported $table->foreignidfor()',
      'role_user: the table was left out because none of its columns is known',
      'grants: foreign key (role_user_id) was left out because of the unknown table "role_user"',
    ]);
  });
});
