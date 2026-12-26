import { describe, it, expect } from 'vitest';
import { parseSqlDdl, parseSQLToERD } from '../sqlParser';
import { outlineErd } from './fixtures/erd-outline';

describe('parseSqlDdl', () => {
  it('parses a basic CREATE TABLE with columns', () => {
    const sql = `CREATE TABLE users (
      id BIGINT PRIMARY KEY,
      name VARCHAR(255) NOT NULL,
      email VARCHAR(255) NOT NULL
    );`;

    const result = parseSqlDdl(sql);
    expect(result.tables).toHaveLength(1);
    expect(result.tables[0].name).toBe('users');
    expect(result.tables[0].columns).toHaveLength(3);
  });

  it('parses PRIMARY KEY and NOT NULL constraints', () => {
    const sql = `CREATE TABLE users (
      id BIGINT PRIMARY KEY,
      name VARCHAR(255) NOT NULL,
      email VARCHAR(255) NOT NULL,
      bio TEXT
    );`;

    const result = parseSqlDdl(sql);
    const table = result.tables[0];

    const idCol = table.columns.find(c => c.name === 'id')!;
    expect(idCol.is_pk).toBe(true);
    expect(idCol.is_nullable).toBe(false);

    const nameCol = table.columns.find(c => c.name === 'name')!;
    expect(nameCol.is_nullable).toBe(false);

    const bioCol = table.columns.find(c => c.name === 'bio')!;
    expect(bioCol.is_nullable).toBe(true);
  });

  it('parses ALTER TABLE ADD FOREIGN KEY', () => {
    const sql = `ALTER TABLE posts ADD FOREIGN KEY (author_id) REFERENCES users(id);`;

    const result = parseSqlDdl(sql);
    expect(result.alterFks).toHaveLength(1);
    expect(result.alterFks[0].sourceTable).toBe('posts');
    expect(result.alterFks[0].targetTable).toBe('users');
    expect(result.alterFks[0].sourceCols).toEqual(['author_id']);
    expect(result.alterFks[0].targetCols).toEqual(['id']);
  });

  it('parses CREATE TABLE with inline FK', () => {
    const sql = `CREATE TABLE posts (
      id BIGINT PRIMARY KEY,
      author_id BIGINT REFERENCES users(id),
      title VARCHAR(255) NOT NULL
    );`;

    const result = parseSqlDdl(sql);
    expect(result.tables).toHaveLength(1);
    const fk = result.tables[0].constraints.find(c => c.type === 'FOREIGN_KEY');
    expect(fk).toBeDefined();
    expect(fk!.columns).toEqual(['author_id']);
    expect(fk!.refTable).toBe('users');
    expect(fk!.refColumns).toEqual(['id']);
  });

  it('parses table-level FOREIGN KEY constraint', () => {
    const sql = `CREATE TABLE orders (
      id BIGINT PRIMARY KEY,
      user_id BIGINT NOT NULL,
      product_id BIGINT NOT NULL,
      FOREIGN KEY (user_id) REFERENCES users(id),
      FOREIGN KEY (product_id) REFERENCES products(id)
    );`;

    const result = parseSqlDdl(sql);
    expect(result.tables).toHaveLength(1);
    const fks = result.tables[0].constraints.filter(c => c.type === 'FOREIGN_KEY');
    expect(fks).toHaveLength(2);
  });

  it('preserves raw types (no normalization at parseSqlDdl level)', () => {
    const sql = `CREATE TABLE test (
      id BIGSERIAL PRIMARY KEY,
      counter SERIAL NOT NULL,
      val VARCHAR(500)
    );`;

    const result = parseSqlDdl(sql);
    const idCol = result.tables[0].columns.find(c => c.name === 'id')!;
    expect(idCol.type).toBe('BIGSERIAL');

    const counterCol = result.tables[0].columns.find(c => c.name === 'counter')!;
    expect(counterCol.type).toBe('SERIAL');

    const valCol = result.tables[0].columns.find(c => c.name === 'val')!;
    expect(valCol.type).toBe('VARCHAR(500)');
  });

  it('parses MySQL column comments and max length', () => {
    const sql = `CREATE TABLE users (
      email VARCHAR(100) NOT NULL COMMENT 'Harus unik'
    );`;

    const result = parseSqlDdl(sql);
    const email = result.tables[0].columns[0];
    expect(email.comment).toBe('Harus unik');
    expect(email.max_length).toBe(100);
  });

  it('does not treat decimal precision as max length', () => {
    const sql = `CREATE TABLE orders (amount DECIMAL(10,2) NOT NULL);`;

    const result = parseSqlDdl(sql);
    const amount = result.tables[0].columns[0];
    expect(amount.max_length).toBeNull();
    expect(amount.numeric_precision).toBe(10);
    expect(amount.numeric_scale).toBe(2);
  });

  it('handles multiple CREATE TABLE statements', () => {
    const sql = `
      CREATE TABLE users (id BIGINT PRIMARY KEY, name VARCHAR(255));
      CREATE TABLE posts (id BIGINT PRIMARY KEY, title VARCHAR(255), author_id BIGINT NOT NULL);
    `;

    const result = parseSqlDdl(sql);
    expect(result.tables).toHaveLength(2);
    expect(result.tables.map(t => t.name)).toEqual(['users', 'posts']);
  });

  it('handles ALTER TABLE ADD COLUMN', () => {
    const sql = `ALTER TABLE users ADD COLUMN avatar_url VARCHAR(500);`;

    const result = parseSqlDdl(sql);
    expect(result.alterAddColumns).toHaveLength(1);
    expect(result.alterAddColumns[0].tableName).toBe('users');
    expect(result.alterAddColumns[0].columns).toHaveLength(1);
    expect(result.alterAddColumns[0].columns[0].name).toBe('avatar_url');
    expect(result.alterAddColumns[0].columns[0].type).toBe('VARCHAR(500)');
  });

  it('ignores SQL dialect noise (ENGINE, DEFAULT CHARSET)', () => {
    const sql = `CREATE TABLE users (
      id BIGINT PRIMARY KEY,
      name VARCHAR(255) NOT NULL
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;`;

    const result = parseSqlDdl(sql);
    expect(result.tables).toHaveLength(1);
    expect(result.tables[0].columns).toHaveLength(2);
  });

  it('stores composite primary key as a table-level constraint', () => {
    const sql = `CREATE TABLE order_items (
      order_id BIGINT NOT NULL,
      product_id BIGINT NOT NULL,
      quantity INT NOT NULL,
      PRIMARY KEY (order_id, product_id)
    );`;

    const result = parseSqlDdl(sql);
    const pkConstraint = result.tables[0].constraints.find(c => c.type === 'PRIMARY_KEY');
    expect(pkConstraint).toBeDefined();
    expect(pkConstraint!.columns).toEqual(['order_id', 'product_id']);
  });

  it('parses inline PK sets is_pk on the column', () => {
    const sql = `CREATE TABLE users (id UUID PRIMARY KEY, name VARCHAR(255));`;

    const result = parseSqlDdl(sql);
    const idCol = result.tables[0].columns[0];
    expect(idCol.type).toBe('UUID');
    expect(idCol.is_pk).toBe(true);
  });

  it('lowercases quoted identifiers', () => {
    const sql = 'CREATE TABLE "Users" ("Id" BIGINT PRIMARY KEY, "Full Name" VARCHAR(255));';
    const result = parseSqlDdl(sql);
    expect(result.tables[0].name).toBe('users');
    expect(result.tables[0].columns.map(c => c.name)).toEqual(['id', 'full name']);
  });

  it('parses ALTER TABLE ... ADD FOREIGN KEY with composite columns', () => {
    const sql = `ALTER TABLE order_items ADD FOREIGN KEY (order_id, product_id) REFERENCES orders(id, product_id);`;
    const result = parseSqlDdl(sql);
    expect(result.alterFks).toHaveLength(1);
    expect(result.alterFks[0].sourceCols).toEqual(['order_id', 'product_id']);
    expect(result.alterFks[0].targetCols).toEqual(['id', 'product_id']);
  });

  it('parses ALTER TABLE without COLUMN keyword', () => {
    const sql = `ALTER TABLE users ADD avatar_url VARCHAR(500);`;
    const result = parseSqlDdl(sql);
    expect(result.alterAddColumns).toHaveLength(1);
    expect(result.alterAddColumns[0].tableName).toBe('users');
  });

  it('handles empty SQL string', () => {
    const result = parseSqlDdl('');
    expect(result.tables).toHaveLength(0);
    expect(result.alterFks).toHaveLength(0);
    expect(result.alterAddColumns).toHaveLength(0);
  });

  it('handles SQL with only comments', () => {
    const result = parseSqlDdl('-- This is a comment\n-- Another comment');
    expect(result.tables).toHaveLength(0);
  });

  it('preserves column order as defined in CREATE TABLE', () => {
    const sql = `CREATE TABLE t (
      a INT, b INT, c INT
    );`;
    const result = parseSqlDdl(sql);
    expect(result.tables[0].columns.map(c => c.name)).toEqual(['a', 'b', 'c']);
  });
});

const importSchema = (sql: string) => outlineErd(parseSQLToERD(sql));

describe('details of an imported schema (BUG-144)', () => {
  it('reads them from PostgreSQL', () => {
    const { tables, relations } = importSchema(`
      CREATE TABLE users (
        id BIGSERIAL PRIMARY KEY,
        email VARCHAR(255) NOT NULL UNIQUE,
        status VARCHAR(20) NOT NULL DEFAULT 'pending',
        age INTEGER CHECK (age >= 18), -- adults only
        tenant_id BIGINT NOT NULL DEFAULT 1,
        created_at TIMESTAMP NOT NULL DEFAULT now(),
        CONSTRAINT users_tenant_email_unique UNIQUE (tenant_id, email),
        CONSTRAINT users_status_check CHECK (status IN ('pending', 'active'))
      );
      COMMENT ON TABLE users IS 'Account table';
      COMMENT ON COLUMN public.users.email IS 'It''s the login';
      CREATE INDEX users_status_idx ON users (status);
      CREATE UNIQUE INDEX CONCURRENTLY IF NOT EXISTS users_email_status_uidx ON public.users USING btree (email, status DESC);
      CREATE TABLE posts (
        id BIGSERIAL PRIMARY KEY,
        user_id BIGINT NOT NULL,
        title VARCHAR(200) NOT NULL DEFAULT '',
        CONSTRAINT posts_user_fk FOREIGN KEY (user_id) REFERENCES users (id) ON DELETE CASCADE ON UPDATE RESTRICT
      );`);

    expect(tables.users).toMatchObject({
      comment: 'Account table',
      columns: {
        id: { is_pk: true, is_unique: false, default_value: null },
        email: { is_unique: true, comment: "It's the login" },
        status: { default_value: "'pending'", is_unique: false },
        tenant_id: { default_value: '1' },
        created_at: { default_value: 'now()' },
      },
      constraints: [
        { kind: 'check', name: null, columns: [], expression: 'age >= 18' },
        { kind: 'check', name: 'users_status_check', columns: [], expression: "status IN ('pending', 'active')" },
      ],
      indexes: [
        { name: 'users_tenant_email_unique', columns: ['tenant_id', 'email'], is_unique: true, algorithm: null },
        { name: 'users_status_idx', columns: ['status'], is_unique: false, algorithm: null },
        { name: 'users_email_status_uidx', columns: ['email', 'status'], is_unique: true, algorithm: 'btree' },
      ],
    });
    expect(tables.posts.columns.title.default_value).toBe("''");
    expect(relations).toEqual([{ from: 'posts.user_id', to: 'users.id', constraint_name: 'posts_user_fk', on_delete: 'cascade', on_update: 'restrict' }]);
  });

  it('reads them from MySQL', () => {
    const { tables, relations } = importSchema(`
      CREATE TABLE \`users\` (
        \`id\` BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
        \`email\` VARCHAR(255) NOT NULL,
        \`status\` ENUM('pending','active') NOT NULL DEFAULT 'pending' COMMENT 'State',
        \`score\` DECIMAL(10,2) DEFAULT 0.00,
        \`bio\` TEXT,
        \`created_at\` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
        PRIMARY KEY (\`id\`),
        UNIQUE KEY \`users_email_status_unique\` (\`email\`,\`status\`),
        KEY \`users_status_index\` (\`status\`) USING BTREE,
        INDEX (\`email\`(20)),
        CONSTRAINT \`users_score_check\` CHECK (\`score\` >= 0)
      ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT='Account table';
      CREATE TABLE \`posts\` (
        \`id\` BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
        \`user_id\` BIGINT UNSIGNED NOT NULL,
        CONSTRAINT \`posts_user_fk\` FOREIGN KEY (\`user_id\`) REFERENCES \`users\` (\`id\`) ON DELETE SET NULL ON UPDATE NO ACTION
      );`);

    expect(tables.users).toMatchObject({
      comment: 'Account table',
      columns: {
        id: { is_pk: true },
        status: { default_value: "'pending'", comment: 'State', enum_values: 'pending, active' },
        score: { default_value: '0.00' },
        bio: { default_value: null },
        created_at: { default_value: 'CURRENT_TIMESTAMP' },
      },
      constraints: [{ kind: 'check', name: 'users_score_check', columns: [], expression: '`score` >= 0' }],
      indexes: [
        { name: 'users_email_status_unique', columns: ['email', 'status'], is_unique: true, algorithm: null },
        { name: 'users_status_index', columns: ['status'], is_unique: false, algorithm: 'btree' },
        { name: 'index:email', columns: ['email'], is_unique: false, algorithm: null },
      ],
    });
    expect(relations).toEqual([{ from: 'posts.user_id', to: 'users.id', constraint_name: 'posts_user_fk', on_delete: 'set null', on_update: 'no action' }]);
  });

  it.each([
    ['character varying(80)', 'VARCHAR', 80],
    ['character varying', 'VARCHAR', null],
    ['CHAR VARYING(80)', 'VARCHAR', 80],
    ['character(10)', 'CHAR', 10],
    ['bit varying(8)', 'BIT', null],
  ])('reads the type %s as %s with length %s', (written, type, max_length) => {
    const { nodes } = parseSQLToERD(`CREATE TABLE public.t (code ${written} DEFAULT 'x'::${written} NOT NULL, next_column integer);`);

    expect(nodes[0].data.columns).toMatchObject([
      { name: 'code', type, max_length, default_value: "'x'", is_nullable: false },
      { name: 'next_column', type: 'INT' },
    ]);
  });

  it.each([
    ['PostgreSQL (pg_dump)', `CREATE TABLE public.users (id integer NOT NULL, email text NOT NULL, tenant_id integer, score integer);
      CREATE TABLE public.posts (id integer NOT NULL, user_id integer NOT NULL);
      ALTER TABLE ONLY public.users ALTER COLUMN id SET DEFAULT nextval('public.users_id_seq'::regclass);
      ALTER TABLE ONLY public.users ADD CONSTRAINT users_pkey PRIMARY KEY (id);
      ALTER TABLE ONLY public.users ADD CONSTRAINT users_email_key UNIQUE (email);
      ALTER TABLE ONLY public.users ADD CONSTRAINT users_email_tenant_unique UNIQUE (email, tenant_id);
      ALTER TABLE public.users ADD CONSTRAINT users_score_check CHECK (score > 0) NOT VALID;
      CREATE INDEX users_tenant_index ON public.users (tenant_id);
      ALTER TABLE ONLY public.posts ADD CONSTRAINT posts_user_fk FOREIGN KEY (user_id) REFERENCES public.users(id) ON DELETE CASCADE;`],
    ['MySQL (phpMyAdmin)', `CREATE TABLE \`users\` (\`id\` int(11) NOT NULL, \`email\` text NOT NULL, \`tenant_id\` int(11), \`score\` int(11)) ENGINE=InnoDB;
      CREATE TABLE \`posts\` (\`id\` int(11) NOT NULL, \`user_id\` int(11) NOT NULL) ENGINE=InnoDB;
      ALTER TABLE \`users\`
        ADD PRIMARY KEY (\`id\`),
        ADD UNIQUE KEY \`email\` (\`email\`),
        ADD UNIQUE KEY \`users_email_tenant_unique\` (\`email\`,\`tenant_id\`),
        ADD CONSTRAINT \`users_score_check\` CHECK (score > 0),
        ADD KEY \`users_tenant_index\` (\`tenant_id\`);
      ALTER TABLE \`users\` MODIFY \`id\` int(11) NOT NULL AUTO_INCREMENT, AUTO_INCREMENT=5;
      ALTER TABLE \`posts\` ADD CONSTRAINT \`posts_user_fk\` FOREIGN KEY (\`user_id\`) REFERENCES \`users\` (\`id\`) ON DELETE CASCADE;`],
  ])('reads constraints and indexes added after the table: %s', (_dialect, sql) => {
    const { tables, relations } = importSchema(sql);

    // Each constraint used to become a column of its own, named "primary", "unique" or "check".
    expect(Object.keys(tables.users.columns)).toEqual(['id', 'email', 'tenant_id', 'score']);
    expect(tables.users.columns.id).toMatchObject({ is_pk: true, is_nullable: false, default_value: null });
    // A dump writes a UNIQUE of one column as a constraint with an automatic name.
    expect(tables.users.columns.email.is_unique).toBe(true);
    expect(tables.users.constraints).toEqual([{ kind: 'check', name: 'users_score_check', columns: [], expression: 'score > 0' }]);
    expect(tables.users.indexes).toEqual([
      { name: 'users_email_tenant_unique', columns: ['email', 'tenant_id'], is_unique: true, algorithm: null },
      { name: 'users_tenant_index', columns: ['tenant_id'], is_unique: false, algorithm: null },
    ]);
    expect(relations).toEqual([{ from: 'posts.user_id', to: 'users.id', constraint_name: 'posts_user_fk', on_delete: 'cascade', on_update: null }]);
  });
});
