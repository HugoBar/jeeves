# Jeeves

Jeeves manages a household pantry: what food is in stock, which recipes can be made from it, and which meals are planned and eaten. It is a self-hosted, installable web app.

## Running Jeeves

### Requirements

- Docker (with Compose)
- Git

### Install

```sh
git clone https://github.com/HugoBar/jeeves.git
cd jeeves
cp .env.example .env   # then set POSTGRES_PASSWORD
docker compose pull
docker compose up -d
```

This downloads the prebuilt image of the newest release (`latest`). To build it from source instead, run `docker compose up -d --build`.

Jeeves is now at <http://localhost:3000>. Set `PORT` in `.env` to use another port. Its data is kept in the `jeeves-db` Docker volume, and it starts again on its own after a reboot.

To run another image, set `JEEVES_IMAGE_TAG` in `.env`: `main` follows every change merged to `main`, before it is released, and a version such as `0.1.0` stays on that release.

Set `POSTGRES_PASSWORD` before the first start: the database is created with it, and changing it later in `.env` does not change it in the database.

Jeeves has no login: anyone who can reach its port, for example from the same Wi-Fi, can see and change everything in it. Only run it on a network you trust.

### Update

```sh
git pull
docker compose pull
docker compose up -d
```

This moves to the newest release, or to the newest `main` image with `JEEVES_IMAGE_TAG=main`. The [release notes](https://github.com/HugoBar/jeeves/releases) list what changed. If you build from source, run `git pull` and `docker compose up -d --build` instead.

New migrations are applied automatically when the app starts. If one fails, the app does not start: `docker compose logs app` shows why.

## Development

- Domain language: [`GLOSSARY.md`](GLOSSARY.md)
- V1 spec and data model: [`docs/v1/`](docs/v1/)
- Architecture decisions: [`docs/adr/`](docs/adr/)

### Requirements

- Node.js 22.13 or later, with [pnpm](https://pnpm.io) (`corepack enable` picks the version pinned in `package.json`)
- A Postgres instance you can connect to, or Docker to run a development one

### Run locally

```sh
pnpm install
cp .env.example .env   # DATABASE_URL already points at the database pnpm db:up starts
pnpm db:up
pnpm db:migrate
pnpm dev               # http://localhost:3000
```

`pnpm dev` and `pnpm dev:empty` start the development database first if nothing answers at a local `DATABASE_URL`, and open Docker Desktop on Windows and macOS if Docker isn't running yet. Otherwise, start Docker yourself.

### Where app code goes

A page folder under `src/app/` keeps its page files at the top. A component used by one page goes in that page's `_components/<name>/` folder, with its CSS Module and tests. Components shared by several pages go in `src/app/_components/<name>/`, and helpers that aren't components go flat in `src/app/_helpers/`. Folders starting with `_` are left out of routing. The Planner follows this; the smaller page folders still keep their components at the top until they grow.

### Run tests and checks

```sh
pnpm test        # Vitest, once
pnpm test:watch  # Vitest, watch mode
pnpm typecheck
pnpm lint
```

New UI tests read the page with DOM queries in happy-dom, using the helpers and sample Meal in `src/app/_helpers/ui-test-helpers.ts`. Older tests match regular expressions on server-rendered HTML; move one over when you touch it.

Two lint rules carry project decisions:

- Code in `src/core/` must not import Next.js, React, Drizzle or anything outside `src/core/` (ADR 0001); inside core, import across folders with `@/core/...`, not `../`. `src/core/boundary.test.ts` checks the rule stays active.
- JSX must not contain hard-coded text. Every user-facing string lives in `src/strings/en.ts` and is read with `t("key")`, or `t("key", { name: value })` for `{name}` placeholders.

### Migrations

Tables are defined in `src/db/schema.ts`; migrations live in `drizzle/`.

```sh
pnpm db:generate  # write a migration from schema changes
pnpm db:migrate   # apply pending migrations to DATABASE_URL
```

### Empty database

```sh
pnpm dev:empty    # dev server on a brand-new database, to see empty states
```

It starts as a fresh install does, with only the seed Food Categories and Meal Types. Its data is thrown away on the next run, and the database at `DATABASE_URL` is never touched. Stop any other dev server first.

To build the image without Compose: `docker build --target app -t jeeves .`

### Releasing

Every merge to `main` publishes the `main` image and one tagged with the commit. Installs only get a change once it is released:

1. On GitHub, create a release from `main` with a new tag `vX.Y.Z` (`0.x` during the beta; a bigger number marks a big change in the app).
2. In the release notes, list what changed and how to update, with a reminder to back up the database first.
3. Publish it. CI runs the checks and the smoke test on the tag, then publishes `X.Y.Z` and moves `latest` to it. A release marked as a pre-release (its tag may end in `-rc.1` or similar) publishes `X.Y.Z` only. Ticking "pre-release" off later does not move `latest`: publish a new release instead.

The update steps run `git pull`, so installs run `main`'s `docker-compose.yml` with the release image: keep changes to it working with the current release, or say otherwise in the notes.
