# CLI Commands

SparseTree provides several command-line tools for managing genealogy data.

## Prerequisites

For FamilySearch commands, you need an access token:

1. Log into [FamilySearch](https://www.familysearch.org/tree/pedigree/)
2. Open browser dev tools (F12)
3. Go to Network tab and find any API request
4. Copy the Authorization header value (without "Bearer" prefix)
5. Tokens last 24+ hours

## Commands

### Download Ancestry Data

```bash
FS_ACCESS_TOKEN=YOUR_TOKEN node scripts/index.ts PERSON_ID [options]
```

**Options:**
| Option | Description |
|--------|-------------|
| `--max=N` | Limit how many generations are visited from the root |
| `--ignore=ID1,ID2` | Skip specific person IDs |
| `--cache=all\|complete\|none` | Cache behavior (default: all) |
| `--oldest=YEAR` | Only include people born after YEAR (supports BC notation) |
| `--tsv=true` | Also generate TSV file during indexing |

When `data/db-<root>.json` already exists, `--max` refreshes people within the limit
using the selected cache mode. It keeps the remaining saved people and uses the
same combined tree in JSON and PostgreSQL. Without a saved full tree, a limited
run writes `data/db-<root>-<max>.json`.

**Examples:**
```bash
# Download 10 generations from a person
FS_ACCESS_TOKEN=$TOKEN node scripts/index.ts KWZJ-VKB --max=10

# Skip problematic IDs
FS_ACCESS_TOKEN=$TOKEN node scripts/index.ts KWZJ-VKB --ignore=XXXX-123,YYYY-456

# Only include post-1500 ancestors
FS_ACCESS_TOKEN=$TOKEN node scripts/index.ts KWZJ-VKB --oldest=1500
```

### Find Lineage Path

```bash
node scripts/find.ts ROOT_ID ANCESTOR_ID [options]
```

**Options:**
| Option | Description |
|--------|-------------|
| `--method=s` | Shortest path (default) |
| `--method=l` | Longest path (useful for detecting cycles) |
| `--method=r` | Random path |
| `--max=N` | Read the tree saved with an N-generation limit (`data/db-ROOT_ID-N.json`) |

**Examples:**
```bash
# Find shortest path between two people
node scripts/find.ts KWZJ-VKB 9CNK-KN3

# Detect cyclic loops with longest path
node scripts/find.ts KWZJ-VKB 9CNK-KN3 --method=l
```

### Print Sorted by Date

```bash
node scripts/print.ts DB_ID [--bio]
```

Print all persons sorted by birth date. Use `--bio` to include biographical text.

### Purge Cached Records

```bash
node scripts/purge.ts ID1,ID2,...            # Clear provider caches
node scripts/purge.ts ID1,ID2,... --erase    # Remove the person everywhere
```

| Option | Description |
|--------|-------------|
| `--erase` | Remove the person from PostgreSQL and every data folder |
| `--dry-run` | List the files (and, with `--erase`, row counts) without changing anything |

IDs need at least four characters including a digit or hyphen. Any other ID or
option is rejected before anything is read.

**Default mode** clears provider caches only. Use it before re-downloading a
record that was corrected at the provider. It removes files in `data/scrape/`,
`data/provider-cache/` and the tree files in `data/`
(`db-*.json`, `*.tsv`) that are named after an ID or mention it in quotes. This
includes cached relatives that link to the person. It does not touch `augment/`,
`favorites/`, `ai/`, settings files or PostgreSQL.

**`--erase`** also resolves each ID to the person and all their provider IDs,
deletes their database rows (including local edits, notes and audit entries),
deletes stored photos that nobody else uses, and removes their files in
`augment/`, `favorites/`, `photos/` and `pruned/`.

- Set `DATABASE_URL` to the same value the app uses. Without it, PostgreSQL is
  not touched. If it is set but the database is unreachable, nothing is deleted.
- A tree root is refused. Remove that root first, then erase the person.
- An imported GEDCOM tree file that holds the person is removed as a whole.
  Re-import a copy of the file without them.
- The command prints every ID it matched. If it stops part-way, run it again
  with all of them.
- It cannot reach backups (including `pg_dump` files), records held by the
  providers, or AI run logs in `data/ai/`. Indexing the tree again brings the
  person back.

If a tree file was removed, run `node scripts/rebuild.ts DB_ID` afterwards.
Rebuilding reads the person cache, so re-download removed relatives first (see
Download Ancestry Data). Without `DATABASE_URL`, index the tree again to
recreate its file.

### Prune Unused Files

```bash
node scripts/prune.ts
```

Move unused FamilySearch cache files to `data/pruned/`. Pruning keeps IDs found
in PostgreSQL or in any saved `data/db-*.json` tree. Set `DATABASE_URL`. The
command requires a store with FamilySearch identities. Moved files are
kept: delete `data/pruned/` yourself when you no longer need them.

### Rebuild Database

```bash
node scripts/rebuild.ts DB_ID     # Rebuild specific database
node scripts/rebuild.ts --all     # Rebuild all databases
node scripts/rebuild.ts DB_ID --max=10
```

Re-extract person data from `data/provider-cache/familysearch/` using the latest
schema. Saved people with missing raw records stay in the tree. Trees with no
FamilySearch cache records, including GEDCOM imports, are skipped.

Set `DATABASE_URL` to also rebuild PostgreSQL transactionally. You can populate
a clean store using a specific root from the raw cache, even when no
`db-DB_ID.json` exists. An explicit `--max` limits the PostgreSQL walk.

For older installations with raw files in `data/person`, run
`node scripts/migrate-legacy-cache.ts` before rebuilding or pruning.

## Data Migration

### Run Migrations

```bash
npm run migrate [-- --status|--dry-run]
```

**Options:**
| Option | Description |
|--------|-------------|
| `--dry-run` | List migrations that would be applied |
| `--status` | Show applied and pending PostgreSQL migrations |

PostgreSQL migrations are forward-only. Add a new versioned migration instead of
editing one that has already been applied.

```bash
node scripts/migrate-local-data-to-postgres.ts --sqlite data/sparsetree.db --dry-run
node scripts/migrate-local-data-to-postgres.ts --sqlite data/sparsetree.db
```

This explicit legacy importer transfers local metadata from an older SQLite file;
it does not alter or delete the source file. See the [database setup and recovery guide](./development.md#postgresql-database) before importing.

### Migrate saved photo filenames

Run this from the project directory after rebuilding provider identities in
PostgreSQL. Stop application writes while running it.

```bash
node scripts/migrate-photo-filenames.ts --dry-run
node scripts/migrate-photo-filenames.ts
```

The command uses `DATABASE_URL` to map FamilySearch IDs to canonical person IDs.
It renames `<FamilySearch ID>[-source].<ext>` to `<person ID>[-source].<ext>` in
`data/photos/`. If the destination exists, it reports the conflict and leaves
both files in place. Files without a matching identity are left in place.

It also copies photos previously moved into `data/blobs/` back into `data/photos/`
when the person has no local file for that source. It keeps the blob files and
PostgreSQL records. The `--dry-run` flag previews changes without writing files
or database rows. You can rerun the command after importing more identities or media.

## Update Script

```bash
./update.sh [options]
```

One-command updates: pulls latest code, installs dependencies, builds, runs migrations, and restarts PM2.

**Options:**
| Option | Description |
|--------|-------------|
| `--dry-run` | Preview what would happen |
| `--no-restart` | Don't restart PM2 |
| `--branch=NAME` | Pull from specific branch |
