# Development Guide

## Project Structure

```
SparseTree/
├── client/          # React + Vite + Tailwind frontend
├── server/          # Node.js API backend
├── shared/          # TypeScript types shared between client/server
├── scripts/         # Migration and utility scripts
├── data/            # Local data storage (git-ignored)
├── .browser/        # Browser automation profile
├── docs/            # Documentation
└── .changelog/      # Release notes by version
```

## Setup

### Prerequisites

- Node.js 22.18+
- npm 9+
- PostgreSQL 15+ for normalized queries and local writes; read-only JSON browsing remains available without it

### Installation

```bash
git clone https://github.com/atomantic/SparseTree.git
cd SparseTree
npm install
npm run build
```

### Development Mode

Start the app with PM2:

```bash
npm run pm2:start
```

- **Frontend**: http://localhost:6373
- **Backend**: http://localhost:6374

The API and CLI commands run TypeScript directly with Node's built-in type stripping.
For server-only development with file watching, run `npm run dev -w server`
after building the shared package. The workspace build checks the server, shared
package, and CLI scripts for TypeScript syntax that requires transformation.

To apply changes to `ecosystem.config.cjs` (script, args, interpreter, env), recreate the processes.
`npm run pm2:restart` keeps the values the process was first registered with, so
delete the registered processes and start them again. PM2 is a local dev dependency,
so use `npx pm2` for subcommands without an npm script:

```bash
npx pm2 delete ecosystem.config.cjs --silent
npm run pm2:start
```

**Note:** Don't use `pm2 kill` or `pm2 delete all` as this server may have multiple PM2 apps running.

### PostgreSQL database

Raw FamilySearch responses live in `data/provider-cache/familysearch/`. Saved
`data/db-*.json` trees provide the read-only fallback. PostgreSQL stores
normalized query data, search indexes, local edits, favorites, relationships,
enrichment, and audit state. There is no SQLite runtime or native SQLite addon. Existing `data/sparsetree.db` files are left untouched;
they can be read only by the explicit legacy metadata importer below.

PostgreSQL is optional for read-only browsing. Without `DATABASE_URL`, or when a
configured server is unavailable, the API starts with JSON-backed read-only views.
Writes that need PostgreSQL return an error. Favorites and saved person details
can be edited in JSON when `DATABASE_URL` is unset. When PostgreSQL is configured
and unavailable, these edits return HTTP 503 and leave the JSON records intact.
The application listener keeps its localhost/private-network default; configuring a
database does not change the listener or expose host controls.

#### Create and initialize a local database

Install PostgreSQL using your operating system's package manager, then create a
local role and database with your normal PostgreSQL administration tools. For a
local development server, for example:

```bash
createuser sparsetree --pwprompt
createdb --owner=sparsetree sparsetree
export DATABASE_URL='postgresql://sparsetree:<password>@localhost:5432/sparsetree'
```

Do not put database credentials in `ecosystem.config.cjs` or commit them. Apply the
baseline and pending forward-only migrations, then rebuild normalized rows from the
provider cache. If your installation still has raw files in `data/person`, run
`node scripts/migrate-legacy-cache.ts` before rebuilding.

```bash
npm run migrate:status
npm run migrate
node scripts/rebuild.ts FAMILYSEARCH_ROOT_ID
```

The server also applies pending migrations before opening its listener when
`DATABASE_URL` is configured. `npm run migrate:dry-run` lists pending work without
applying it. The migration ledger records version, name, and SQL checksum; an
applied migration whose source changes is rejected. Rebuilds are transactional and
preserve canonical IDs and local rows. To rebuild a clean store, first create an
empty PostgreSQL database, then run the migration and rebuild commands above.

If you saved photos before enabling PostgreSQL, run the
[photo filename migration](./cli.md#migrate-saved-photo-filenames) after the rebuild
so those photos appear on person pages. If you also import a legacy database, run
the photo migration after the import to recover any photos held in blob storage.

#### Transfer local data from an older installation

Stop application writes and put the old SQLite database at `data/sparsetree.db`
before the first PostgreSQL rebuild. Both `scripts/rebuild.ts` and
`scripts/index.ts` read its FamilySearch ID mappings using Python 3's standard
`sqlite3` module. Reusing the original person IDs keeps bookmarked person URLs
and saved photos and augmentation files linked to the same people.

Apply the PostgreSQL migrations, rebuild FamilySearch data, then run the one-time
importer. Both the rebuild and the importer open the SQLite database read-only.

```bash
node scripts/migrate-local-data-to-postgres.ts --sqlite data/sparsetree.db --dry-run
node scripts/migrate-local-data-to-postgres.ts --sqlite data/sparsetree.db
```

The importer maps people to their rebuilt FamilySearch identities and restores
other provider IDs, people without a FamilySearch ID, their tree memberships,
and non-FamilySearch relationships. The dry run reports what the import would
copy and what PostgreSQL already has. Keep the legacy file and blob files as backups.

If PostgreSQL already assigned different IDs, rebuild against a separate empty
PostgreSQL database using the original SQLite snapshot and the new database URL.
The same recovery applies if an earlier import left some local data behind.
Save any edits made in PostgreSQL since the original rebuild before switching
databases. Reapply those edits manually after the rebuild and import, then verify
the recovered data before retiring the previous database.

#### Backups and recovery

Back up the PostgreSQL query store with PostgreSQL's standard tools:

```bash
pg_dump --format=custom --file=/path/to/sparsetree.dump "$DATABASE_URL"
pg_restore --list /path/to/sparsetree.dump
```

To restore, stop the app and create a new, empty database on the same PostgreSQL
host and port as your existing `DATABASE_URL`. Replace the placeholders below
with your connection details. Use an administrative role that can create the
database and restore its contents, and set the database owner to the app role.
Supply credentials as appropriate for your PostgreSQL environment.

```bash
createdb --host=HOST --port=5432 --username=ADMIN --owner=APP_USER sparsetree_restored
pg_restore --host=HOST --port=5432 --username=ADMIN --exit-on-error --dbname=sparsetree_restored /path/to/sparsetree.dump
export DATABASE_URL="postgresql://APP_USER:PASSWORD@HOST:5432/sparsetree_restored"
npm run migrate
```

After the restore succeeds, the new `DATABASE_URL` points the app at the restored
database and migrations bring it up to date.

Start the app and check the restored data before removing the old database. If the
restore fails, keep the old database and backup; create another empty database
before retrying.
Raw provider JSON is separate and remains the rebuild source, so back up both the
PostgreSQL database and `data/` when preserving a complete installation. A lost or
empty query store can be recreated by applying migrations and rebuilding from the
JSON cache.

When PostgreSQL is unreachable, the server starts with read-only JSON fallback.
Missing/empty stores and transient connection failures also select JSON for reads;
a later request retries PostgreSQL. If a PostgreSQL read fails partway through, its
partial results are discarded before retrying from JSON. SQL and programming errors
are surfaced. PostgreSQL writes are never retried against JSON after an uncertain
outcome, and database deletion preserves the JSON graph if PostgreSQL is unavailable.

#### Local metadata behavior

Local overrides and their claim/event IDs survive provider rebuilds and take
precedence on person reads. FamilySearch refreshes write raw JSON and normalized
PostgreSQL rows transactionally. Augmentation JSON files remain backups and are
imported lazily into PostgreSQL. The sample-data command rebuilds the sample graph
from a local JSON tree in PostgreSQL; it does not generate a SQLite database file.

Person search uses a GIN-indexed `person_search.search_document`, refreshed by
transactional person and alias/occupation claim triggers. Search keeps literal
phrase matching with a prefix on the final word: `John Smi` matches `John Smith`,
while `mit` does not. Punctuation separates words, case and common combining accents
are folded, and operators are literal words. Phrase matches cannot span fields.
Results, filters, counts, and pagination are calculated in PostgreSQL before people
are loaded.

The PostgreSQL integration tests create and remove a unique schema in the dedicated
test database named by `SPARSETREE_TEST_DATABASE_URL`. Do not point this variable at
a production database.

```bash
SPARSETREE_TEST_DATABASE_URL="$DATABASE_URL" npm run test:integration
```

## Build

```bash
npm run build                    # Build all workspaces
npm run build -w client          # Build client only
npm run build -w server          # Build server only
npm run build -w shared          # Build shared types only
```

## NPM Scripts

| Script | Description |
|--------|-------------|
| `npm run build` | Build all packages |
| `npm run dev` | Start development servers |
| `npm run migrate` | Run pending data migrations |
| `npm run migrate:status` | Check migration status |
| `npm run migrate:dry-run` | Preview migrations |

## Browser Automation

SparseTree uses Playwright to connect to a persistent Chrome instance for genealogy provider scraping.

### Start the Browser

```bash
./.browser/start.sh
```

Or with custom CDP port:

```bash
CDP_PORT=9920 ./.browser/start.sh
```

The browser profile is stored in `.browser/data/` to persist logins.

The script finds Chrome or Chromium on macOS and Linux. These environment variables change its behavior:

- `CHROME`: path or command name of the browser to launch
- `CDP_PORT`: port for the browser SparseTree launches (default `9920`)
- `SHARED_CDP_PORTS`: ports of already-running browsers to reuse, separated by spaces or commas (default `5556`; empty for none)
- `OPEN_APP_TAB=0`: do not open the web UI in a tab

### Connect via Web UI

1. Navigate to `/settings/browser`
2. Click "Connect" to attach Playwright
3. Navigate to `/providers/genealogy` to log into providers

### CDP Configuration

- Default port: `9920`
- The server takes its defaults from `CDP_PORT` and `SHARED_CDP_PORTS`
- Config file: `data/browser-config.json` (saved values override the environment)
- Auto-connect: Can be enabled to connect on server start

## Git Workflow

### Branches

- **main**: Active development
- **release**: Push `main` to `release` to trigger the GitHub Release workflow

### Pushing Changes

Always use rebase:

```bash
git pull --rebase --autostash && git push
```

### Releasing

```bash
# Run /release: picks the version bump, bumps package.json, and renames
# .changelog/NEXT.md to .changelog/v{version}.md
# Then push main and trigger the release:
git push origin main:release
```

Do not bump `package.json` or create `.changelog/v{version}.md` by hand during development.
The release workflow creates a GitHub Release from those notes. If `NEXT.md` was not renamed, the workflow releases its contents and archives them on `main`.

### Commit Guidelines

- Create commits after each feature or bug fix
- Add an entry to `.changelog/NEXT.md` for each change

### Release Changelog

Unreleased changes accumulate in `.changelog/NEXT.md`. Each release keeps its notes in `.changelog/v{version}.md`.

See `.changelog/README.md` for detailed format.

## Testing

```bash
npm run test:unit                # Vitest unit tests (tests/unit)
npm run test:integration         # Vitest integration tests (tests/integration)
npm run test:ci                  # Unit and integration tests with coverage
npm run test:browser             # Playwright browser specs; starts its own Vite dev server on port 16373
npm run test:scraper             # Playwright scraper specs; use synthetic pages, no provider login
npm test -w client -- --run      # Client Vitest suite once (without --run it watches for changes in a terminal)
```

The live PostgreSQL and indexer integration specs read `SPARSETREE_TEST_DATABASE_URL` and
are skipped when it is unset (see [PostgreSQL database](#postgresql-database)). The root
`npm test` runs Vitest in watch mode in a terminal, and there is no `npm test -w server` script.

## Code Style

- ES modules (`"type": "module"` in package.json)
- Functional programming preferred over classes
- No `try/catch` if it can be avoided
- No `window.alert`/`window.confirm` - use toast and modals
- DRY and YAGNI design patterns
- Full URL paths for routes (no spawning modals without deep links)

## Theme System

CSS variables in `client/src/index.css` with Tailwind utilities:

- Use `text-app-*`, `bg-app-*`, `border-app-*` classes
- Theme toggle in sidebar footer
- Dark mode: `.dark` class on `<html>`

See `client/tailwind.config.js` for all theme utilities.

## API access boundary

The API and Vite development/preview servers bind to loopback (`localhost`) by default.
Only `localhost`, `127.0.0.1`, and `::1` are considered local binds. Any other
`HOST` (API) or `VITE_HOST` (development UI/proxy) requires a non-empty
`SPARSETREE_API_TOKEN` supplied privately in the process environment. PM2 passes
these settings through; never put the token in tracked configuration or a
`VITE_` environment variable, which could bundle it into client code.

When a token is configured, every HTTP handler (including AI Toolkit and health)
requires `Authorization: Bearer <token>`, even if the API itself uses a loopback
bind. This also protects a development proxy forwarding requests to a local API.
Missing/malformed credentials return 401; incorrect credentials return 403.
The token is neither logged nor returned. The current web UI has no token entry
flow: keep its normal development use on loopback, and use authenticated API
clients for external access. Do not inject a token into a proxy for all callers.

Without a token the API still refuses requests that come from other websites,
returning 403 before any handler runs:

- every route (API and built UI) requires a `Host` of `localhost`, `127.0.0.1`
  or `[::1]`, which blocks DNS rebinding;
- an `/api` request with an `Origin` header must match a `CORS_ORIGIN` entry
  (loopback entries also match under the other loopback names) or the request's
  own `Host`; a loopback origin that the browser marks
  `Sec-Fetch-Site: same-origin` (`vite preview`, or a dev server on another port
  behind its proxy) is also accepted. `Origin: null` is rejected;
- an `/api` request with no `Origin` but `Sec-Fetch-Site: cross-site` (an image
  or link on another site) is rejected.

Clients that send neither header, such as `curl`, scripts and local agents, are
unaffected. A token-free proxy or `tailscale serve` setup under a non-loopback
name must forward a loopback `Host` to the API and list its exact public origin
in `CORS_ORIGIN`. These checks do not apply when a token is configured.

`CORS_ORIGIN` is a comma-separated list of exact HTTP(S) origins (default:
`http://localhost:6373`); wildcards, paths and embedded credentials are rejected.
CORS does not grant API access, and credentialed CORS is disabled. Keep deployments
on private networks. Independently configured proxies must preserve bearer
headers and must not expose a token-free local listener. Browser/CDP access remains private. FamilySearch browser
session tokens are available only to internal refresh/indexing jobs through
`browserService.getFamilySearchToken()`; `/api/browser/token` no longer exists.
