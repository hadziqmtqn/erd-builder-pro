# ERD design defaults

Read this before you create or change an ERD. These are defaults. Follow the user's AI Rules (`workspace_get_rules`, `user_rules.erd`) and the user's direct instructions first. If the existing diagram already follows a different convention, keep the diagram consistent and mention the difference instead of rewriting it.

Rules marked (checked) are also checked by the app when you propose; its warnings come back in the preview.

## Before you design

- Find out the database engine (PostgreSQL, MySQL/MariaDB, SQLite, SQL Server). Use the diagram's setting, the repository's config, or ask. Types differ per engine.
- When syncing from code, the code wins: copy what the migrations or schema files say, and list anything that breaks these defaults as a suggestion, not a change.

## Naming

- snake_case for tables, columns, indexes, and constraints. (checked: tables and columns)
- Table names plural (`users`, `order_items`). (checked) Pivot tables join both names; follow what the project already uses (`role_user` or `roles_users`).
- Foreign key columns: `<singular_table>_id` (`user_id`, `order_id`).
- Booleans read as a yes/no question: `is_active`, `has_paid`.
- Timestamps end in `_at` (`paid_at`), dates in `_on` or `_date`.
- No reserved words as names (`order`, `user`, `group` as a column name), no spaces, no abbreviations the team does not already use.

## Keys

- Every table has a primary key. (checked)
- Default: `id bigint` auto-increment. (checked: bigint) Use UUID (v7 when available) when ids are exposed in URLs, generated offline or on clients, or merged across databases.
- Natural keys (email, code, slug) get a unique constraint, not the primary key role.
- Composite primary keys only for pure pivot tables.

## Relationships

- Tables in one diagram are related; a diagram of several tables without any relationship is flagged. (checked)
- Every relationship is a real foreign key to an existing table and column with the same type. The app refuses DBML that links different kinds of types, such as `char(36)` to `uuid`. It accepts types of one family (integers of any size, text types, `decimal` and `numeric`, `datetime` and `timestamp`, two enums), so copy those from the code as they are.
- Every foreign key column has an index (PostgreSQL does not add one by itself).
- Choose `ON DELETE` on purpose: `cascade` for owned children (order items of an order), `restrict` for references that must not disappear (orders of a customer), `set null` only when the column is nullable and the row still makes sense alone.
- Many-to-many always goes through a pivot table with a unique constraint on the pair.
- One-to-one: a foreign key with a unique constraint on the dependent side.

## Columns and types

- Money: `decimal(19,4)` or integer minor units (cents). Never `float` or `double`.
- Time: `timestamptz` on PostgreSQL; on MySQL store UTC in `datetime`/`timestamp` and say so in a note.
- Status and type fields: a lookup table when values change or carry data; an enum or a check constraint when the set is small and fixed. Write the allowed values in the column note.
- Text: `varchar(n)` with a real limit for short fields (email 255, code 50); `text` for long content.
- `NOT NULL` by default; make a column nullable only when "unknown" or "not yet" is a real state.
- Every table has `created_at` and `updated_at`. Add soft delete (`deleted_at`) only when the product needs restore or audit, and say that unique constraints must then include it or use a partial index.
- JSON columns only for data the app never filters or joins on; otherwise model it as columns or a child table.

## Structure

- Normalize to third normal form. Duplicate data only for a stated reason (reporting, history snapshot such as the price on an order item), and write the reason in the table note.
- Store each fact once. Derived values (totals, counts) are computed unless there is a performance reason, which goes in a note.
- Split a table when a group of columns is optional together or changes at a different rate (`users` and `user_profiles`).
- Multi-tenant apps: every tenant-owned table carries the tenant key (`team_id`, `organization_id`), indexed, and part of the unique constraints that must hold per tenant.

## Indexes and constraints

- Unique constraints for every business rule "there can be only one" (one email per user, one SKU per team).
- Indexes for columns used in lookups, joins, and sorting that the user mentioned. Do not add speculative indexes.
- Name constraints and indexes predictably: `<table>_<columns>_unique`, `<table>_<columns>_index`, `<table>_<column>_foreign`.

## Notes and documentation

- Add a table note saying what one row means ("one row per paid order").
- Add column notes for units, allowed values, and anything not obvious from the name.
- Do not invent business rules. If something is unclear (can an order have several customers?), ask the user before you model it.

## When you finish

In the preview, list:
- tables and relationships added, changed, or removed;
- any default you did not follow and why (user rule, existing convention, code);
- the warnings the app returned, and whether you fixed them.
