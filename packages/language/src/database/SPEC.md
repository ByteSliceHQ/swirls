# Database Blocks — Language Specification

> Declares Postgres databases in `.swirls` files with a Prisma-language `@prisma` schema island: ones Swirls manages, and ones the customer already runs. Also `migration` blocks for data transforms and the `type: database` node.

**Status:** Draft
**Version:** 0.2.0

---

## Overview

A `database` block declares a Postgres and its tables, written in the Prisma schema
language inside an `@prisma { }` island. `@ts` blocks reach it through an injected, fully
typed client (`context.db.<name>`), and `query` blocks read it with SQL.

Who owns the database depends on one field:

|                | No `connection:`                             | `connection: <name>`                                    |
| -------------- | -------------------------------------------- | ------------------------------------------------------- |
| Ownership      | **Swirls-managed**: provisioned and operated | **The customer's own**: it already exists               |
| Reached by     | A connection string Swirls holds             | The account behind the `connection` block               |
| Schema         | The source of truth; each deploy migrates it | A description of what is there; a deploy only checks it |
| Structure      | Swirls creates and changes tables            | Swirls never changes tables, columns or indexes         |
| Reads / writes | `context.db`, `query` blocks                 | The same                                                |

Swirls does **not** reinterpret the `@prisma` island: it hands the schema to Prisma's own
toolchain for validation, migration, and client generation.

This specification covers:

1. **`database <name> { }`** — Top-level declaration: a Prisma schema island.
2. **`migration <name> { }`** — Top-level declaration: an ordered data transform.
3. **The `@prisma` island** — a new embedded-language block type alongside `@ts` / `@sql` / `@json`.
4. **`type: database` node** — forward reference to the governed mutation surface (implemented separately).

---

## 1. `database` block

There is **no** `type:` field — the keyword `database` identifies the block.

### Syntax

```swirls
database <name> {
  label: "<optional label>"
  description: "<optional description>"
  schema: @prisma {
    // Prisma schema language, verbatim
    model User {
      id    Int    @id @default(autoincrement())
      email String @unique
    }
  }
}
```

### Fields

| Field         | Required | Description                                                                                    |
| ------------- | -------- | ---------------------------------------------------------------------------------------------- |
| `label`       | no       | Human-readable label.                                                                          |
| `description` | no       | Human-readable description.                                                                    |
| `connection`  | no       | Name of a top-level `connection` block: the customer's own database (see below).               |
| `schema`      | yes      | `@prisma` island: the Prisma schema language, verbatim (models, enums, relations, attributes). |

### The customer's own database: `connection: <name>`

```swirls
connection shop_account {
  provider: postgres
}

database shop {
  connection: shop_account
  schema: @prisma {
    model Order {
      id    String @id
      total Int

      @@map("orders")
    }
  }
}
```

The connection holds the account and is bound per environment; no address or credential
appears in the file. The schema needs only the tables and columns the project uses.
Anything else in the database is left alone and not reported.

Swirls never changes the structure of a connected database, so these are errors on one:

- `migration` blocks that target it
- `unique` rules in a `model` block (they need an index)
- `timeline: true` in a `model` block (it needs a table of the platform's)
- `data` triggers on it (a change made outside Swirls would never start one)
- nested `connection <name> { }` blocks

`title`, `search`, `immutable`, `readonly`, `lock` and `append_only` work as usual. They
hold for writes made through Swirls, not for writes made elsewhere.

### Nested `connection` blocks

Optional named connections for direct application access to a managed database. Each declared connection is provisioned with its own connection string (cloud UI or CLI).

```swirls
connection app {
  label: "Application connection"
  description: "Primary app database access"
}
```

| Field         | Required | Description                 |
| ------------- | -------- | --------------------------- |
| `label`       | no       | Human-readable label.       |
| `description` | no       | Human-readable description. |

### The `@prisma` island

`@prisma { ... }` is brace-balanced like `@ts` / `@json` / `@sql`. Because the Prisma
schema language uses double-quoted strings and `//` / `///` line comments (no
single-quoted strings, no block comments), only those two constructs can hide a brace
from the lexer. The island content is captured verbatim as `schemaSource` and is not
re-lexed by Swirls.

Physical table and column names are controlled by standard Prisma **`@@map`** (model →
table) and **`@map`** (field → column) attributes. Without them, the model name is the
Postgres table name (PascalCase models require quoted identifiers in raw SQL). Swirls
passes these attributes through to migrations, client generation, and the data browser
unchanged.

---

## 2. `migration` block

A checksum diff cannot express intent like "collapse `first_name` and `last_name` into
`name`", so data transforms are declared as their own block. They run in `order` after
the schema migration, each exactly once, via typed Prisma query-builder code.

### Syntax

```swirls
migration <name> {
  database: <database_block_name>
  order: <non-negative integer>
  operation: @ts {
    // typed Prisma Next data-migration body
  }
}
```

### Fields

| Field       | Required | Description                                                                            |
| ----------- | -------- | -------------------------------------------------------------------------------------- |
| `database`  | yes      | Bare identifier naming a declared `database` block.                                    |
| `order`     | yes      | Non-negative integer; unique per target database. Migrations apply in ascending order. |
| `operation` | yes      | `@ts` island holding the typed Prisma data-migration body.                             |

---

## 3. `type: database` node

Beside the full injected client available in `code` nodes, a first-class `database` node
is an **opt-in governed surface** for mutations a customer wants visible in `flow { }`,
addressable by `policy`, gateable by `review:`, and traced. Implemented separately from
this language milestone.

```swirls
node purge_stale: database {
  database: <database_block_name>
  operation: delete           // query | insert | update | delete | transaction
  review: { enabled: true }
  condition: @ts { return context.nodes.root.output.confirmed === true }
  run: @ts {
    return context.db.<name>.user.deleteMany({ where: { /* ... */ } })
  }
}
```

The declared `operation` mints a capability-narrowed view of the generated client
(`query` exposes reads only, `delete` exposes `delete`/`deleteMany` only, and so on);
`transaction` receives the full client inside a `$transaction` scope. The narrowing is a
compile-time type error in the `@ts` island, enforced by per-operation type views over
the one generated client.

| `operation`   | Client exposes                                 |
| ------------- | ---------------------------------------------- |
| `query`       | `findMany`, `findFirst`, `count`, `aggregate`  |
| `insert`      | `create`, `createMany`                         |
| `update`      | `update`, `updateMany`, `upsert`               |
| `delete`      | `delete`, `deleteMany`                         |
| `transaction` | the full client, inside a `$transaction` scope |

### Running a `query` block

A node can run a named `query` block instead. Its output is the rows, and `params`
returns a value for each `{{name}}` in the SQL.

```swirls
node large_orders: database {
  query: large_orders
  params: @ts { return { minimum: context.nodes.root.input.minimum } }
}
```

Such a node takes no `database`, `operation`, `run` or `condition`. A `query` block is
read-only; writes go through `run`, where the model settings hold.

---

## 4. Validation rules (summary)

- Unique `database` block names; valid resource-name format; non-empty `@prisma` schema.
- Unique `migration` block names; `database:` must reference a declared `database` block
  (local file or workspace); `order` must be a non-negative integer, unique per target
  database; `operation:` must be a non-empty `@ts` block.
- `connection:` must reference a declared `connection` block (local file or workspace), and
  a connected database takes none of the settings listed in section 1.
- A `database` node has either `query`, with optional `params`, or `database`, `operation`
  and `run`.
- **Prisma-schema correctness is deliberately NOT validated here.** The deploy path owns
  it via Prisma's own validator and migration engine. The language layer only checks the
  Swirls envelope around the schema.

---

## 5. Code organization

Implementation lives under `packages/language/src/database/` (`ast.ts`, `parser.ts`,
`validator.ts`, tests). The `@prisma` island is a `FencedBlockLang` in
`packages/language/src/lexer.ts`. Cross-file `database:` references resolve through the
workspace resource index (`databases` / `databaseBlocks`).

---

## 6. AST (conceptual)

- `DatabaseDecl` — top-level `database` block (name, label, description, schemaSource, schemaBlock).
- `PrismaBlockInfo` — the `@prisma` island content + inner range (for LSP forwarding).
- `MigrationDecl` — top-level `migration` block (name, database, order, operation @ts block).

---

## 7. Design decisions

| Decision            | Choice                                                                                       |
| ------------------- | -------------------------------------------------------------------------------------------- |
| Top-level keyword   | `database` for both kinds; `connection:` says the customer owns it. No `type` field.         |
| Schema language     | Prisma schema language via `@prisma`, delegated to Prisma's toolchain (not reinterpreted).   |
| Data migrations     | Declared `migration` block, ordered, in `.swirls` (repo-local, deploy-atomic, diff-visible). |
| Mutation governance | First-class `type: database` node with `operation` capability narrowing.                     |
