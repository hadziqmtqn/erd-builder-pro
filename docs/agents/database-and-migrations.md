# Database modes, Prisma and migrations

Read this before you change a Prisma schema, a migration, startup code, or a check for the database or install mode. The table of modes is in [`AGENTS.md`](../../AGENTS.md#database-modes).

## Asking for the mode

- Use the functions in `server/lib/config.ts`: `isLocalPostgres()`, `useLocalAuth()`, `isSsoAuthMode()`, `isDesktopMode()`, `isDesktopInstall()`. Do not read the environment variables yourself.
- `isDesktopMode()` only says that the database is SQLite (or that `DATABASE_URL` is empty), which is also true in the Docker image. Automatic sign-in, admin for every user and every other single-user allowance must use `isDesktopInstall()`. Anything else gives every user of a Docker server admin rights.

## Prisma

- Prisma needs a driver adapter: `@prisma/adapter-pg` or `@prisma/adapter-better-sqlite3`.
- `prisma.config.ts` picks the schema and the migrations folder from `DB_VARIANT` (`pg` by default, `sqlite`, `supabase`). The schema files hold no database URL.
- There is one generated client, for the variant that was generated last. `npm run dev` and `npm run test:pg` generate PostgreSQL, and `npm run test:sqlite` puts the PostgreSQL client back when it ends. If a query uses the wrong model, delete `node_modules/.prisma/client` and generate again.
- `npm run dev:pg:local` also pushes the schema; `npm run dev` and `npm run dev:api` do not.
- `postinstall` generates the Supabase client and then the PostgreSQL client, so `@prisma/client` types follow `schema.pg.prisma`. Keep that order.

## Changing the schema

- Keep migrations additive and idempotent. Never reset, truncate or rebuild user data, and never rely on a fresh database: test an existing one from the previous release too.
- Change `prisma/schema.pg.prisma` with a migration in `prisma/migrations-pg/`, and `prisma/schema.sqlite.prisma` with one in `prisma/migrations-sqlite/`. The PostgreSQL migration comes from `npm run db:migrate:pg:local`; the steps for SQLite are in [`CONTRIBUTING.md`](../../CONTRIBUTING.md#system-database-changes).
- The Prisma schema and its migration own every table. `server/lib/startup-migration.ts` may only add columns or keep data of older versions compatible, never define a table.
- `npm run build:cli` copies the SQLite schema to `cli/prisma/`. Keep `cli/prisma/schema.sqlite.prisma`, `cli/prisma/schema.sql` and `scripts/schema.sql` in step with it.
- Put every repair of old tables in `updateDatabase` (`server/lib/database-update.ts`), not in `server/run.ts`. The server runs it at its start and after a Restore, so a backup of an older version can be used at once.
