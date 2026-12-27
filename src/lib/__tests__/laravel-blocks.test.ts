import { beforeAll, describe, expect, it } from 'vitest';
import { loadDbmlCore } from '@/lib/dbml-core';
import { parseRepositorySchema } from '../repository-schema';
import { alter, create, file, migrate } from './fixtures/laravel';

// The parser is ~15 MB; loading it in parallel test workers can exceed the 10 s hook default.
beforeAll(() => loadDbmlCore(), 60_000);

const posts = { columns: ['id', 'title'], key: ['id'], indexes: ['unique column title'] };
const calls = "$table->id(); $table->string('title')->unique();";

describe('Laravel migrations, in every way a block is written (BUG-177)', () => {
  it.each([
    ['a static closure', `Schema::create('posts', static function (Blueprint $table) { ${calls} });`],
    ['a closure with use (...)', `Schema::create('posts', function (Blueprint $table) use ($teams, &$done) { ${calls} });`],
    ['a static closure with use (...) and a return type', `Schema::create('posts', static function (Blueprint $table) use ($teams): void { ${calls} });`],
    ['another variable name', `Schema::create('posts', function (Blueprint $posts) { ${calls.replaceAll('$table', '$posts')} });`],
    ['an arrow function', "Schema::create('posts', fn (Blueprint $table) => [$table->id(), $table->string('title')->unique()]);"],
    ['another connection', `Schema::connection(config('app.reports')['name'])->create('posts', function (Blueprint $table) { ${calls} });`],
    ['a connection in a variable', `$schema = Schema::connection($this->getConnection()); $schema->create('posts', function (Blueprint $table) { ${calls} });`],
    ['a schema builder from a call', `Capsule::schema()->create('posts', function (Blueprint $table) { ${calls} });`],
    ['a schema builder of a connection', `DB::connection('reports')->getSchemaBuilder()->create('posts', function (Blueprint $table) { ${calls} });`],
    ['a block in another closure', `Schema::withoutForeignKeyConstraints(function () { Schema::create('posts', static function (Blueprint $table) { ${calls} }); });`],
    ['a text block with an apostrophe before it', `DB::statement(<<<SQL\n  -- it's { not PHP\n  SELECT 1\n  SQL); Schema::create('posts', function (Blueprint $table) { ${calls} });`],
  ])('reads %s', (_what, up) => {
    expect(migrate(up)).toMatchObject({ tables: { posts }, warnings: [] });
    expect(migrate(create('posts', 'id()'), up.replace("create('posts'", "table('posts'"))).toMatchObject({ tables: { posts }, warnings: [] });
  });

  it('reads a method with arguments as if its code were in up()', () => {
    const { tables, types, warnings } = migrate(`<?php return new class extends Migration {
      public function up(): void {
        Schema::create($this->table(), function (Blueprint $table) { static::keys($table); $this->address($table, 'home'); $this->address($table, $kind); });
        $this->rename('users', to: 'house', from: 'home');
        $this->each('users');
        $this->log('done');
      }
      private function table(): string { return 'users'; }
      private static function keys(Blueprint $blueprint): void { $blueprint->id(); }
      private function address(Blueprint $table, string $name): void { $table->string($name, 80); $table->string("{$name}_zip"); }
      private function rename(string $table, string $from, string $to): void { Schema::table($table, fn (Blueprint $row) => $row->renameColumn($from, $to)); }
      private function each(string $table): void { Schema::table($table, function (Blueprint $table) { $table->softDeletes(); }); }
      private function log(string $text): void { info($text); }
    };`);

    expect(tables).toEqual({ users: { columns: ['id', 'house'], key: ['id'], indexes: [] } });
    expect(types['users.house']).toBe('VARCHAR(80)');
    expect(warnings).toEqual([`${file(1)}: dynamic name in $table->string() cannot be evaluated; skipped`, `${file(1)}: skipped Schema::table($table) because the name is not plain text`]);
  });

  it('reads the methods of the migration that up() calls', () => {
    const { tables, warnings } = migrate(`<?php return new class extends Migration {
      public function up(): void {
        $this->createUsers();
        $this->createPosts();
        if ($this->isMysql()) { DB::statement('ANALYZE TABLE posts'); }
      }
      private function createUsers(): void { Schema::create('users', function (Blueprint $table) { $table->id(); }); }
      private function createPosts(): void { Schema::create('posts', function (Blueprint $table) { ${calls} }); $this->createUsers(); $this->createPosts(); }
      private function isMysql(): bool { return Schema::getConnection()->getDriverName() === 'mysql'; }
      public function down(): void { $this->dropAll(); }
      private function dropAll(): void { Schema::drop('posts'); }
    };`);

    expect(tables).toEqual({ users: { columns: ['id'], key: ['id'], indexes: [] }, posts });
    expect(warnings).toEqual([]);
  });

  it.each([
    ['Schema::dropColumns() with a list', "Schema::dropColumns('posts', ['title', 'slug']);", { posts: { columns: ['id'], key: ['id'], indexes: [] } }],
    ['Schema::dropColumns() with one name', "Schema::dropColumns('posts', 'title');", { posts: { columns: ['id', 'slug'], key: ['id'], indexes: [] } }],
    ['$table->rename()', alter('posts', "rename('articles')", 'softDeletes()'), { articles: { ...posts, columns: ['id', 'title', 'slug', 'deleted_at'] } }],
    ['Schema::whenTableDoesntHaveColumn()', "Schema::whenTableDoesntHaveColumn('posts', 'body', function (Blueprint $table) { $table->text('body'); });", { posts: { ...posts, columns: ['id', 'title', 'slug', 'body'] } }],
  ])('applies %s', (_what, up, tables) => {
    expect(migrate(create('posts', 'id()', "string('title')->unique()", "string('slug')"), up)).toMatchObject({ tables, warnings: [] });
  });

  it('reads a block that is written in another block', () => {
    const { tables, warnings } = migrate(create('users', 'id()'), create('posts', 'id()'), "Schema::table('users', function (Blueprint $table) { $table->string('name'); Schema::table('posts', function (Blueprint $table) { $table->string('title'); }); $table->string('email'); });");

    expect(tables).toMatchObject({ users: { columns: ['id', 'name', 'email'] }, posts: { columns: ['id', 'title'] } });
    expect(warnings).toEqual([]);
  });

  it('keeps a table that is there when a migration only creates a missing one', () => {
    const { tables, warnings } = migrate(create('posts', 'id()', "string('title')"), `if (! Schema::hasTable('posts')) { ${create('posts', 'id()')} }`);

    expect(tables.posts.columns).toEqual(['id', 'title']);
    expect(warnings).toEqual([]);
  });

  it('says nothing about an up() without changes', () => {
    expect(migrate(create('posts', 'id()'), '')).toEqual(migrate(create('posts', 'id()')));
  });

  it('keeps the foreign keys to a table that $table->rename() renames', () => {
    const { foreignKeys } = migrate(create('posts', 'id()'), create('comments', 'id()', "foreignId('post_id')->constrained()"), alter('posts', "rename('articles')"));

    expect(foreignKeys).toEqual(['comments.post_id > articles.id']);
  });

  it('reads migrations with the same time in the order of Laravel, by their names', () => {
    const migration = (name: string, up: string) => ({ path: `database/migrations/2026_01_01_000000_${name}.php`, content: `<?php function up() { ${up} }` });
    const files = [migration('create_teams_slug', alter('teams', "string('slug')")), migration('create_teams', create('teams', 'id()'))];

    expect(parseRepositorySchema('laravel', files)).toMatchObject({ warnings: [], dbml: expect.stringContaining('"slug" VARCHAR') });
  });
});

describe('Laravel migrations with a name in Schema::…() that is not plain text (BUG-177)', () => {
  it.each([
    ["Schema::create($tableNames['roles'], function (Blueprint $table) { $table->id(); });", "Schema::create($tableNames['roles'])"],
    ["Schema::table(config('auth.table'), function (Blueprint $table) { $table->string('role'); });", "Schema::table(config('auth.table'))"],
    ["Schema::connection('logs')->table($name, function (Blueprint $table) { $table->string('role'); });", 'Schema::table($name)'],
    ["Schema::table('us' . $suffix, function (Blueprint $table) { $table->string('role'); });", "Schema::table('us' . $suffix)"],
    ['Schema::table("{$prefix}users", function (Blueprint $table) { $table->string(\'role\'); });', 'Schema::table("{$prefix}users")'],
    ['Schema::dropIfExists($name);', 'Schema::dropIfExists($name)'],
    ["Schema::rename('users', $name);", "Schema::rename('users', $name)"],
    ["Schema::dropColumns($name, 'email');", "Schema::dropColumns($name, 'email')"],
    ["Schema::dropColumns('users', ['email', $name]);", "Schema::dropColumns('users', ['email', $name])"],
  ])('changes nothing and warns: %s', (up, call) => {
    const before = migrate(create('users', 'id()', "string('email')"));

    expect(migrate(create('users', 'id()', "string('email')"), up)).toEqual({
      ...before,
      warnings: [`${file(2)}: skipped ${call} because the name is not plain text`],
    });
  });

  it('gives one warning for all of them in a migration', () => {
    const block = 'function (Blueprint $table) { $table->id(); }';
    const { tables, warnings } = migrate(create('users', 'id()'), `Schema::create($names['roles'], ${block}); Schema::create($names['teams'], ${block}); Schema::create($names['roles'], ${block});`);

    expect(Object.keys(tables)).toEqual(['users']);
    expect(warnings).toEqual([`${file(2)}: skipped Schema::create($names['roles']), Schema::create($names['teams']) because the name is not plain text`]);
  });

  it('warns when the columns of a table are written somewhere else', () => {
    const { tables, warnings } = migrate(create('users', 'id()'), "Schema::create('posts', $this->columns(...));");

    expect(Object.keys(tables)).toEqual(['users']);
    expect(warnings).toEqual([`${file(2)}: skipped Schema::create('posts', $this->columns(...)) because its closure is not in up()`]);
  });
});

describe('Laravel migrations with if, foreach and nested closures in a block (BUG-177)', () => {
  it('reads every call on its own, with its own modifiers', () => {
    const { tables, types, warnings } = migrate(`Schema::create('items', function (Blueprint $table) {
      $table->id();
      if (Schema::getConnection()->getDriverName() === 'pgsql') {
        $table->string('a');
        $table->string('b')->unique();
        $table->integer('c')->default(5);
      }
      $table->string('d')->nullable();
      foreach ([1, 2] as $i) { $table->string('e'); $table->index('e'); } $table->string('f')->comment('if (x) { $table->string("no"); }');
      $table->after('a', function (Blueprint $table) { $table->string('g'); $table->string('h')->nullable(); });
      try { $table->string('i'); } catch (Throwable) {}
      if ($table->getTable() === 'items') $table->string('j');
    });`);

    expect(tables.items).toEqual({ columns: ['id', 'a', 'b', 'c', 'd', 'e', 'f', 'g', 'h', 'i', 'j'], key: ['id'], indexes: ['unique column b', 'index (e)'] });
    expect(types).toMatchObject({ 'items.a': 'VARCHAR', 'items.c': 'INT = 5', 'items.d': 'VARCHAR null', 'items.g': 'VARCHAR', 'items.h': 'VARCHAR null', 'items.i': 'VARCHAR' });
    expect(warnings).toEqual([]);
  });

  const branches = `${file(1)}: only the last branch of an if or match was read, and another one gives a different schema`;

  it.each([
    ['else in a block', "Schema::create('items', function (Blueprint $table) { if ($teams) { $table->string('a'); } else { $table->string('b'); } });", ['b'], [branches]],
    ['elseif in a block', "Schema::create('items', function (Blueprint $table) { if ($x) { $table->string('a'); } elseif ($y) { $table->string('b'); } });", ['b'], [branches]],
    ['match in a block', "Schema::create('items', function (Blueprint $table) { match ($driver) { 'mysql' => $table->char('a', 16), 'pgsql' => $table->uuid('b'), default => null }; });", ['b'], [branches]],
    ['else around the blocks', `if ($x) { ${create('items', "string('a')")} } else { ${create('items', "string('b')")} }`, ['b'], [branches]],
    ['if in a branch', "Schema::create('items', function (Blueprint $table) { if ($x) { if ($y) { $table->string('a'); } else { $table->string('b'); } } else { if ($y) { $table->string('c'); } else { $table->string('d'); } } $table->string('e'); });", ['d', 'e'], [branches]],
    ['else without a change', "Schema::create('items', function (Blueprint $table) { if ($x) { $table->string('a'); } else { $names = $table->getColumns(); } $table->string('b'); });", ['a', 'b'], []],
    ['if without else', "Schema::create('items', function (Blueprint $table) { if ($x) { $table->string('a'); } if ($y) { $table->string('b'); } });", ['a', 'b'], []],
  ])('reads the last branch that changes the schema, and says so when another one gives a different schema: %s', (_what, up, columns, warnings) => {
    const result = migrate(up);

    expect(result.tables.items.columns).toEqual(columns);
    expect(result.warnings).toEqual(warnings);
  });

  it.each([
    ['the same change', "if (Schema::hasIndex('items', 'by_a')) { $table->dropIndex('by_a'); } else { $table->dropIndex(['a']); }"],
    ['a change that does nothing here', "if ($sqlite) { $table->dropIndex(['a']); } elseif ($mysql) { $table->dropFullText(['a']); } else { $table->getColumns(); }"],
  ])('says nothing when every branch gives the same table: %s', (_what, code) => {
    const { tables, warnings } = migrate(create('items', "string('a')", "index('a')"), `Schema::table('items', function (Blueprint $table) { ${code} });`);

    expect(tables.items.columns).toEqual(['a']);
    expect(warnings).toEqual([]);
  });

  it('does not mix the branches for two databases', () => {
    const { tables, foreignKeys } = migrate(
      create('artists', "increments('id')", "string('public_id', 26)", "string('name')"),
      `if (DB::getDriverName() === 'sqlite') {
        ${create('artists_new', "string('id', 26)->primary()", "string('name')")}
        Schema::drop('artists');
        Schema::rename('artists_new', 'artists');
      } else {
        ${alter('artists', "dropColumn('id')", "renameColumn('public_id', 'id')", "primary('id')")}
      }
      ${create('songs', 'id()', "string('artist_id', 26)", "foreign('artist_id')->references('id')->on('artists')")}`,
    );

    expect(tables.artists).toEqual({ columns: ['id', 'name'], key: ['id'], indexes: [] });
    expect(foreignKeys).toEqual(['songs.artist_id > artists.id']);
  });

  it('reads a block in a closure without a parameter', () => {
    const { tables, warnings } = migrate(create('posts', 'id()'), `Schema::whenTableDoesntHaveColumn('posts', 'title', function () { ${alter('posts', "string('title')")} }); Schema::table('posts', static function (): void { DB::table('posts')->update(['title' => 'a']); });`);

    expect(tables.posts.columns).toEqual(['id', 'title']);
    expect(warnings).toEqual([]);
  });

  it('warns when the table is handed to code that is not in the migration', () => {
    const { tables, warnings } = migrate("Schema::create('items', function (Blueprint $table) { $table->id(); NestedSet::columns($table); $this->helper->addOwner($table, 'x'); $each = function () use ($table) {}; if (isset($table)) {} });");

    expect(tables.items.columns).toEqual(['id']);
    expect(warnings).toEqual([`${file(1)}: changes made by NestedSet::columns() cannot be read`, `${file(1)}: changes made by $this->helper->addOwner() cannot be read`]);
  });
});

describe('Laravel migrations with a column name that is not plain text (BUG-177)', () => {
  const tables = [
    create('teams', 'id()'),
    create('items', 'id()', "string('code')", "foreignId('team_id')->constrained()", "foreignId('owner_id')"),
  ];

  it.each([
    "unique([$key, 'code'])", "index(['code', self::KEY])", "primary([$key, 'code'])", "primary($key)", "unique('co' . $x)", 'index("code_{$x}")', "index([DB::raw('lower(code)')], 'by_code')",
    "foreign([$key, 'owner_id'])->references('id')->on('teams')", "foreign('owner_id')->references('id')->on($teams)", "foreign('owner_id')->references($key)->on('teams')",
    'string($name)', "string('co' . $x)", 'foreignId($key)->constrained()', 'morphs($name)', 'renameIndex($from, $to)', 'dropMorphs($name)', 'dropConstrainedForeignId($name)', "rename($name)",
  ])('changes nothing and warns: %s', call => {
    expect(migrate(...tables, alter('items', call))).toEqual({
      ...migrate(...tables),
      warnings: [`${file(3)}: dynamic name in $table->${call.split('(')[0].toLowerCase()}() cannot be evaluated; skipped`],
    });
  });

  it('keeps the column when only its foreign key has such a name', () => {
    const { tables: { items }, foreignKeys, warnings } = migrate(...tables, alter('items', "foreignId('editor_id')->constrained($teams)", "foreignId('buyer_id')->constrained('te' . $x)"));

    expect(items.columns).toEqual(['id', 'code', 'team_id', 'owner_id', 'editor_id', 'buyer_id']);
    expect(foreignKeys).toEqual(['items.team_id > teams.id']);
    expect(warnings).toEqual([`${file(3)}: dynamic name in $table->foreignid() cannot be evaluated; skipped`]);
  });

  it('joins plain texts, and reads the old array()', () => {
    const { tables: { items }, warnings } = migrate(...tables, alter('items', "string('na' . 'me')", "unique(array('code', 'name'))"));

    expect(items.columns).toContain('name');
    expect(items.indexes).toEqual(['unique (code, name)']);
    expect(warnings).toEqual([]);
  });
});
