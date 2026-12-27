import { beforeAll, describe, expect, it } from 'vitest';
import { loadDbmlCore } from '@/lib/dbml-core';
import { alter, create, file, migrate } from './fixtures/laravel';

// The parser is ~15 MB; loading it in parallel test workers can exceed the 10 s hook default.
beforeAll(() => loadDbmlCore(), 60_000);

const typesOf = (...calls: string[]) => Object.values(migrate(create('items', ...calls)).types);

describe('Laravel columns (BUG-177)', () => {
  it.each([
    ["integerIncrements('id')", 'INT'], ["mediumIncrements('id')", 'MEDIUMINT'], ["integer('id', true)", 'INT'], ["unsignedBigInteger('id', autoIncrement: true)", 'BIGINT'], ["bigInteger('id')->autoIncrement()", 'BIGINT'],
  ])('makes the primary key of %s', (call, type) => {
    const { tables, types, warnings } = migrate(create('items', call));

    expect({ key: tables.items.key, types, warnings }).toEqual({ key: ['id'], types: { 'items.id': type }, warnings: [] });
  });

  it.each([
    ["decimal('a')", 'DECIMAL(8,2)'], ["decimal('a', 10)", 'DECIMAL(10,2)'], ["decimal('a', 10, 0)", 'DECIMAL(10,0)'], ["decimal('a', places: 4, total: 12)", 'DECIMAL(12,4)'], ["string('a', length: 40)", 'VARCHAR(40)'], ["char(column: 'a', length: 2)", 'CHAR(2)'],
    ["tinyText('a')", 'TEXT'], ["softDeletesDatetime('a')", 'TIMESTAMP null'], ["softDeletesTz('a', precision: 3)", 'TIMESTAMP null'], ["string('a')->nullable(false)", 'VARCHAR'], ["string('a')->nullable(true)", 'VARCHAR null'], ["string('a')?->nullable()", 'VARCHAR null'],
  ])('reads %s', (call, type) => {
    const { types, warnings } = migrate(create('items', "string('code')", call));

    expect(types['items.a']).toBe(type);
    expect(warnings).toEqual([]);
  });

  it.each([
    ['timestampsTz()', ['created_at', 'updated_at']], ['nullableTimestampsTz()', ['created_at', 'updated_at']], ['datetimes()', ['created_at', 'updated_at']], ['timestamps(precision: 3)', ['created_at', 'updated_at']],
    ['softDeletesDatetime()', ['deleted_at']], ['softDeletes(precision: 3)', ['deleted_at']], ['rememberToken()', ['remember_token']],
  ])('gives the columns of %s', (call, columns) => {
    const { tables, types, warnings } = migrate(create('items', "string('code')", call));

    expect(tables.items.columns).toEqual(['code', ...columns]);
    expect(Object.values(types).slice(1).every(type => type.endsWith(' null'))).toBe(true);
    expect(warnings).toEqual([]);
  });

  it.each([
    ['dropTimestamps()', 'timestamps()'], ['dropTimestampsTz()', 'timestampsTz()'], ['dropSoftDeletes()', 'softDeletes()'], ['dropSoftDeletesTz()', 'softDeletesTz()'], ["dropSoftDeletes('gone_at')", "softDeletes('gone_at')"], ['dropRememberToken()', 'rememberToken()'],
    ["dropMorphs('owner')", "morphs('owner')"], ["dropMorphs('owner', 'by_owner')", "nullableUuidMorphs('owner', 'by_owner')"], ["dropConstrainedForeignId('team_id')", "foreignId('team_id')->constrained()"], ["dropConstrainedForeignId('team_id')", "foreignId('team_id')->index()->constrained()"],
    ['dropConstrainedForeignIdFor(Team::class)', 'foreignIdFor(Team::class)->constrained()'], ["dropConstrainedForeignIdFor(\\App\\Models\\Team::class, 'owner_id')", "foreignIdFor(\\App\\Models\\Team::class, 'owner_id')->constrained()"], ['dropForeignIdFor(Team::class)', 'foreignIdFor(Team::class)'],
  ])('takes back with %s what %s added', (drop, add) => {
    const before = migrate(create('teams', 'id()'), create('items', "string('code')"));
    const added = migrate(create('teams', 'id()'), create('items', "string('code')", add));

    expect(added.tables.items.columns.length).toBeGreaterThan(1);
    expect(migrate(create('teams', 'id()'), create('items', "string('code')", add), alter('items', drop))).toEqual(before);
  });

  it('keeps the default, the comment and the keys of a column that is changed', () => {
    const { tables, types, warnings } = migrate(
      create('items', "string('code')->default('x')->comment('old')->unique()", "integer('rate')->default(0)->index()"),
      alter('items', "string('code', 40)->change()", "bigInteger('rate')->default(1)->comment('new')->change()"),
    );

    expect(types).toEqual({ 'items.code': "VARCHAR(40) = 'x' // old", 'items.rate': 'BIGINT = 1 // new' });
    expect(tables.items.indexes).toEqual(['unique column code', 'index (rate)']);
    expect(warnings).toEqual([]);
  });

  it('keeps an enum only as long as the column is one', () => {
    const { types, warnings } = migrate(create('items', "enum('status', ['open', 'done'])", "string('kind')"), alter('items', "string('status', 20)->change()", "enum('kind', ['a', 'b'])->change()"));

    expect(types).toEqual({ 'items.status': 'VARCHAR(20)', 'items.kind': 'ENUM items_kind [a, b]' });
    expect(warnings).toEqual([]);
  });

  it('maps a spatial column to VARCHAR, so the rest of the schema can be read', () => {
    const { types, warnings } = migrate(create('places', "geometry('area', subtype: 'polygon')", "point('spot')->nullable()", "string('name')"));

    expect(types).toEqual({ 'places.area': 'VARCHAR', 'places.spot': 'VARCHAR null', 'places.name': 'VARCHAR' });
    expect(warnings).toEqual([
      `${file(1)}: $table->geometry('area') has no type in DBML; mapped to VARCHAR`,
      `${file(1)}: $table->point('spot') has no type in DBML; mapped to VARCHAR`,
    ]);
  });
});

describe('Laravel defaults and comments (BUG-177)', () => {
  it.each([
    ["default('')", " = ''"], ["default('a')", " = 'a'"], ["default('it\\'s')", " = 'it\\'s'"], ["default('App\\\\Models\\\\User')", " = 'App\\Models\\User'"], ["default('C:\\\\')", " = 'C:\\'"], ['default("[]")', " = '[]'"], ["default('a' . 'b')", " = 'ab'"],
    ['default(0)', ' = 0'], ['default(-1.5)', ' = -1.5'], ['default(TRUE)', ' = true'], ['default(value: false)', ' = false'], ['default(null)', ''],
    ["default(DB::raw('now()'))", ' = now()'], ["default(new Expression('(JSON_ARRAY())'))", ' = (JSON_ARRAY())'], ["default(\\DB::raw(\"'{}'::jsonb\"))", " = '{}'::jsonb"], ["default(DB::raw('0'))", ' = 0'], ["useCurrent()", ' = CURRENT_TIMESTAMP'],
  ])('reads ->%s', (call, value) => {
    const { types, warnings } = migrate(create('items', "string('code')", `string('a')->${call}`));

    expect(types['items.a']).toBe(`VARCHAR${value}`);
    expect(warnings).toEqual([]);
  });

  it.each([
    ["comment('it\\'s')", " // it's"], ["comment('App\\\\Models\\\\User')", ' // App\\Models\\User'], ["comment('one\ntwo')", ' // one two'], ["comment('C:\\\\')", ' // C:\\ '], ['comment("tab\\tand \\"quotes\\"")', ' // tab\tand "quotes"'], ["comment('')", ''],
  ])('reads ->%s and keeps the columns below it', (call, value) => {
    const { types, warnings } = migrate(create('items', `string('a')->${call}`, "string('b')->comment('below')"));

    expect(types).toEqual({ 'items.a': `VARCHAR${value}`, 'items.b': 'VARCHAR // below' });
    expect(warnings).toEqual([]);
  });

  it('leaves out what only running the code can tell, and says so once for a migration', () => {
    const { types, warnings } = migrate(create('items', "string('a')->default(Status::Open->value)", "string('b', self::LENGTH)->default(json_encode([]))->comment($text)", "string('c')->default(\"v{$x}\")", "decimal('d', $total, 2)", "string('e')->default('x')"));

    expect(types).toEqual({ 'items.a': 'VARCHAR', 'items.b': 'VARCHAR', 'items.c': 'VARCHAR', 'items.d': 'DECIMAL', 'items.e': "VARCHAR = 'x'" });
    expect(warnings).toEqual([`${file(1)}: left out because it is not plain text: default of items.a, length of items.b, default of items.b, comment of items.b, default of items.c, and 1 more`]);
  });
});

describe('Laravel enums (BUG-177)', () => {
  it('reads the values that DBML can hold', () => {
    expect(typesOf("enum('a', ['open', 'in progress', \"it's\"])", "enum('b', array('x', 'x', 'y'))", "enum('c', [0, 1])", "enum(column: 'd', allowed: ['x'])", "enum('e', ['v' . '1'])")).toEqual([
      "ENUM items_a [open, in progress, it\\'s]", 'ENUM items_b [x, y]', 'ENUM items_c [0, 1]', 'ENUM items_d [x]', 'ENUM items_e [v1]',
    ]);
  });

  it.each([
    ["enum('status', Status::values())", 'dynamic values for'], ["enum('status', ['open', $other])", 'dynamic values for'], ["enum('status', [])", 'dynamic values for'],
    ["enum('status', ['', 'open'])", 'values DBML cannot hold for'], ["enum('status', ['a \"b\"'])", 'values DBML cannot hold for'], ["enum('status', ['a, b', 'c'])", 'values DBML cannot hold for'],
    ["enum('status', ['a // b'])", 'values DBML cannot hold for'], ["enum('status', ['a [b]'])", 'values DBML cannot hold for'], ["enum('status', ['a\\\\'])", 'values DBML cannot hold for'],
  ])('maps to VARCHAR as a whole: %s', (call, reason) => {
    const { types, warnings } = migrate(create('orders', 'id()', call));

    expect(types['orders.status']).toBe('VARCHAR');
    expect(warnings).toEqual([`${file(1)}: ${reason} $table->enum('status')${reason.startsWith('dynamic') ? ' cannot be evaluated' : ''}; mapped to VARCHAR`]);
  });

  it('reads an enum of a table whose name starts with an underscore or a digit, or has other letters', () => {
    const { types, warnings } = migrate(create('_logs', "enum('level', ['low'])"), create('2fa', "enum('kind', ['sms'])"), create('größe', "enum('maß', ['cm'])"));

    expect(types).toEqual({ '_logs.level': 'ENUM logs_level [low]', '2fa.kind': 'ENUM _2fa_kind [sms]', 'größe.maß': 'ENUM gr_e_ma [cm]' });
    expect(warnings).toEqual([]);
  });

  it('shares an enum that gets the same name and has the same values', () => {
    const { types, warnings } = migrate(create('order', "enum('item_status', ['open', 'done'])"), create('order_item', "enum('status', ['open', 'done'])"));

    expect(types).toEqual({ 'order.item_status': 'ENUM order_item_status [open, done]', 'order_item.status': 'ENUM order_item_status [open, done]' });
    expect(warnings).toEqual([]);
  });

  it('numbers the enums that get the same name and have other values', () => {
    const { types, warnings } = migrate(
      create('order', "enum('item_status', ['open', 'done'])"),
      create('Order_Item', "enum('status', ['new'])", "enum('status_2', ['a'])"),
      create('order_item-status', "enum('2', ['a'])"),
    );

    expect(types).toEqual({
      'order.item_status': 'ENUM order_item_status [open, done]',
      'order_item.status': 'ENUM Order_Item_status_2 [new]',
      'order_item.status_2': 'ENUM Order_Item_status_2_2 [a]',
      'order_item-status.2': 'ENUM Order_Item_status_2_2 [a]',
    });
    expect(warnings).toEqual([]);
  });
});
