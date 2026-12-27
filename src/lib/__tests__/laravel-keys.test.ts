import { beforeAll, describe, expect, it } from 'vitest';
import { loadDbmlCore } from '@/lib/dbml-core';
import { alter, create, file, migrate } from './fixtures/laravel';

// The parser is ~15 MB; loading it in parallel test workers can exceed the 10 s hook default.
beforeAll(() => loadDbmlCore(), 60_000);

describe('Laravel foreign keys (BUG-177)', () => {
  it.each([
    ["foreignId('api_key_id')->constrained()", 'api_keys', 'items.api_key_id > api_keys.id'],
    ["foreignId('category_id')->constrained()", 'categories', 'items.category_id > categories.id'],
    ["foreignId('person_id')->constrained()", 'people', 'items.person_id > people.id'],
    ["foreignId('batch_id')->constrained()", 'batches', 'items.batch_id > batches.id'],
    ["foreignId('media_id')->constrained()", 'media', 'items.media_id > media.id'],
    ["foreignId('user')->constrained('people')", 'people', 'items.user > people.id'],
    ["foreignId('user_id')->constrained(table: 'people', indexName: 'by_user')", 'people', 'items.user_id > people.id'],
    ["foreignId('user_id')->constrained(indexName: 'by_user')", 'users', 'items.user_id > users.id'],
    ["foreignId('user_id')?->constrained()", 'users', 'items.user_id > users.id'],
    ["foreignIdFor(User::class)->constrained()", 'users', 'items.user_id > users.id'],
    ["foreignIdFor(\\App\\Models\\ApiKey::class)->constrained()", 'api_keys', 'items.api_key_id > api_keys.id'],
    ["foreignIdFor(UserData::class, 'extra_id')->nullable()->constrained()", 'user_data', 'items.extra_id > user_data.id'],
    ["foreignIdFor(model: User::class, column: 'owner_id')->constrained('people')", 'people', 'items.owner_id > people.id'],
    ["foreign(['user_id'])->references(['id'])->on('users')", 'users', 'items.user_id > users.id'],
  ])('finds the table of %s', (call, target, foreignKey) => {
    const column = call.startsWith('foreign(') ? ["foreignId('user_id')"] : [];
    const { foreignKeys, warnings } = migrate(create(target, 'id()'), create('items', ...column, call));

    expect(foreignKeys).toEqual([foreignKey]);
    expect(warnings).toEqual([]);
  });

  it('follows the key of the column in constrained(), as Laravel does', () => {
    const { foreignKeys, warnings } = migrate(create('countries', "string('code')"), create('items', "foreignId('country_id')"), create('teams', "foreignId('id')", "foreignId('uuid')"), create('members', "foreignId('team_uuid')->constrained(column: 'uuid')"));

    expect(foreignKeys).toEqual(['members.team_uuid > teams.uuid']);
    expect(warnings).toEqual([]);
  });

  it.each([
    ["uuid('id')->primary()", 'UUID'], ["ulid('id')->primary()", 'ULID'], ['id()', 'BIGINT'], ["increments('id')", 'BIGINT'], ["char('id', 36)->primary()", 'UUID'],
  ])('gives foreignIdFor() the type of the key %s', (key, type) => {
    expect(migrate(create('teams', key), create('items', 'foreignIdFor(Team::class)')).types['items.team_id']).toBe(type);
  });

  it('skips foreignIdFor() with a model in a variable', () => {
    const { tables, warnings } = migrate(create('items', 'id()', 'foreignIdFor($model)->constrained()', "foreignIdFor($model, 'user_id')->nullable()"));

    expect(tables.items.columns).toEqual(['id', 'user_id']);
    expect(warnings).toEqual([`${file(1)}: dynamic name in $table->foreignidfor() cannot be evaluated; skipped`]);
  });

  it.each([
    ["onDelete('cascade')", 'delete: cascade'], ["onDelete('SET NULL')", 'delete: set null'], ["onUpdate('no action')->onDelete('restrict')", 'delete: restrict, update: no action'], ['cascadeOnUpdate()->nullOnDelete()', 'delete: set null, update: cascade'],
    ['noActionOnDelete()', 'delete: no action'], ['nullOnUpdate()->restrictOnDelete()', 'delete: restrict, update: set null'], ["cascadeOnDelete()->onDelete('restrict')", 'delete: restrict'],
  ])('keeps the rules of ->%s', (rules, written) => {
    const expected = { references: [`items.user_id > users.id [${written}]`], warnings: [] };

    expect(migrate(create('users', 'id()'), create('items', `foreignId('user_id')->constrained()->${rules}`))).toMatchObject(expected);
    expect(migrate(create('users', 'id()'), create('items', "foreignId('user_id')", `foreign('user_id')->references('id')->on('users')->${rules}`))).toMatchObject(expected);
  });

  it('names a rule that it cannot read', () => {
    const { references, warnings } = migrate(create('users', 'id()'), create('items', "foreignId('user_id')->constrained()->onDelete($rule)"));

    expect(references).toEqual(['items.user_id > users.id']);
    expect(warnings).toEqual([`${file(2)}: left out because it is not plain text: delete rule of items.user_id`]);
  });

  it('leaves out only the foreign key whose column type cannot be linked to the key', () => {
    const { tables, foreignKeys, warnings } = migrate(
      create('users', 'id()', "string('code', 5)->unique()"),
      create('posts', 'id()', "string('user_id')", "foreign('user_id')->references('id')->on('users')", "foreignId('editor_id')->constrained('users')", "enum('kind', ['a'])", "foreign('kind')->references('code')->on('users')"),
    );

    expect(tables.posts.columns).toEqual(['id', 'user_id', 'editor_id', 'kind']);
    expect(foreignKeys).toEqual(['posts.editor_id > users.id']);
    expect(warnings).toEqual([
      'posts: foreign key (user_id) was left out because its type VARCHAR differs from "users.id" (BIGINT)',
      'posts: foreign key (kind) was left out because its type ENUM differs from "users.code" (VARCHAR)',
    ]);
  });

  it.each([
    ["unsignedInteger('to')", 'id()', 'id'], ["string('to', 9)", "string('code', 5)->unique()", 'code'], ["char('to', 9)", "string('code', 5)->unique()", 'code'], ["enum('to', ['a'])", "enum('kind', ['a', 'b'])->unique()", 'kind'],
  ])('keeps the foreign key of %s to %s, a type of the same family (BUG-178)', (column, key, name) => {
    const { foreignKeys, warnings } = migrate(create('users', key), create('posts', column, `foreign('to')->references('${name}')->on('users')`));

    expect(foreignKeys).toEqual([`posts.to > users.${name}`]);
    expect(warnings).toEqual([]);
  });
});

describe('Laravel indexes and primary keys (BUG-177)', () => {
  it.each([
    ["string('a')->index()", ['index (a)']], ["string('a')->index('by_a')", ['index (a)']], ["string('a')->unique()->index()", ['unique column a']], ["softDeletes('a')->index()", ['index (a)']], ["foreignId('a')->nullable()->index()->constrained('items')", ['index (a)']],
  ])('gives %s the index of Laravel', (call, indexes) => {
    expect(migrate(create('items', 'id()', call)).tables.items).toEqual({ columns: ['id', 'a'], key: ['id'], indexes });
  });

  it.each([
    ["string('a')->index()", ["dropIndex(['a'])"]], ["string('a')->index('by_a')", ["dropIndex('by_a')"]], ["string('a')->index()", ["string('a')->index(false)->change()"]], ["string('a')->unique()", ["string('a')->unique(false)->change()"]],
    ["string('a')->index()", ["renameIndex('items_a_index', 'by_a')", "dropIndex('by_a')"]], ["string('a')->unique()", ["renameIndex('items_a_unique', 'one_a')", "dropUnique('one_a')"]], ["string('a')->primary()", ["string('a')->primary(false)->change()"]],
  ])('takes back %s with %s', (call, changes) => {
    const { tables, warnings } = migrate(create('items', call), alter('items', ...changes));

    expect(tables.items).toEqual({ columns: ['a'], key: [], indexes: [] });
    expect(warnings).toEqual([]);
  });

  it('keeps one index when the same one is added again', () => {
    expect(migrate(create('items', "string('a')->index()"), alter('items', "index('a')", "index(['a'], 'by_a')")).tables.items.indexes).toEqual(['index (a)', 'index (a)']);
  });

  it('reads a primary key that is written above its columns', () => {
    expect(migrate(create('item_tag', "primary(['item_id', 'tag_id'])", "foreignId('item_id')", "foreignId('tag_id')"))).toMatchObject({ tables: { item_tag: { key: ['item_id', 'tag_id'] } }, warnings: [] });
  });

  it('leaves out a primary key with a column it does not know', () => {
    const { tables, warnings } = migrate(create('item_tag', "foreignId('item_id')", "foreignId($other)", "primary(['item_id', 'tag_id'])"));

    expect(tables.item_tag).toEqual({ columns: ['item_id'], key: [], indexes: [] });
    expect(warnings).toEqual([
      `${file(1)}: dynamic name in $table->foreignid() cannot be evaluated; skipped`,
      `${file(1)}: primary key (item_id, tag_id) of item_tag was left out because of the unknown column "tag_id"`,
    ]);
  });

  it.each(['getTable()', "engine('InnoDB')", 'innoDb()', "charset('utf8mb4')", "collation('utf8mb4_bin')", "dropFullText(['a'])", "dropSpatialIndex(['a'])"])('says nothing about %s, which changes nothing in the diagram', call => {
    expect(migrate(create('items', "string('a')", call))).toEqual(migrate(create('items', "string('a')")));
  });

  it.each(["fullText(['a'])", "vector('b', 3)", "rawIndex('lower(a)', 'by_a')"])('warns about %s, which it does not know', call => {
    expect(migrate(create('items', "string('a')", call)).warnings).toEqual([`${file(1)}: unsupported $table->${call.split('(')[0].toLowerCase()}()`]);
  });
});
