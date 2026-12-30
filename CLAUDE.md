# CLAUDE.md

Guidance for Claude Code when working with this repository.

## Project Overview

SparseTree is a genealogy toolkit for creating local databases of your family tree from multiple providers (FamilySearch, Ancestry, WikiTree; 23andMe downloads are not supported yet), with a web UI for browsing, searching, and visualizing your tree. The "sparse tree" feature lets you mark interesting ancestors as favorites and generate simplified visualizations.

## Quick Reference

| Resource | Description |
|----------|-------------|
| [docs/architecture.md](./docs/architecture.md) | Data model, storage layout, identity system |
| [docs/api.md](./docs/api.md) | API endpoint reference |
| [docs/cli.md](./docs/cli.md) | CLI command reference |
| [docs/development.md](./docs/development.md) | Development setup, PM2, browser automation |
| [docs/providers.md](./docs/providers.md) | Genealogy provider configuration |
| [docs/roadmap.md](./docs/roadmap.md) | Detailed phase documentation |
| [PLAN.md](./PLAN.md) | High-level roadmap |

## Essential Commands

```bash
# Development
npm start                            # Rebuild and recreate app (ports 6373/6374)
npm run build                        # Build all packages

# Migrations
npm run migrate                      # Apply pending PostgreSQL schema migrations
npm run migrate:status               # Check migration status

# Update
./update.sh                          # Pull, build, migrate, restart

# Download ancestry
FS_ACCESS_TOKEN=TOKEN node scripts/index.ts PERSON_ID --max=10
```

## Project Structure

```
client/                         # React + Vite + Tailwind frontend
server/                         # Node.js API backend
  src/
    lib/                        # Core library modules
      config.ts                 # API credentials, rate limits
      postgres-writer.ts        # Rebuild query data from JSON
      graph/                    # Path finding algorithms
      familysearch/             # FamilySearch API integration
    services/                   # Business logic
    db/                         # PostgreSQL schema & service
shared/                         # TypeScript types
scripts/                        # CLI tools
  index.ts                      # Main indexer CLI
  find.ts                       # Path finder CLI
  prune.ts                      # Prune orphan cache
  purge.ts                      # Purge records
  rebuild.ts                    # Rebuild databases
  migrate.ts                    # Data migrations
data/                           # Local storage (git-ignored)
docs/                           # Documentation
```

## Architecture Summary

```
Layer 3: Local Overrides    → User edits (PostgreSQL local_override)
Layer 2: Normalized Data    → PostgreSQL (person, life_event, parent_edge, etc.)
Layer 1: Raw Provider Cache → JSON files (data/provider-cache/familysearch/*.json)
```

- **Canonical IDs**: ULIDs (26-char, owned by SparseTree)
- **External IDs**: Provider-specific (FamilySearch, Ancestry, etc.)
- **PostgreSQL**: Normalized query data and local edits; JSON remains the provider-cache source and read fallback
- **DATABASE_URL**: Optional; without it, read-only API views fall back to JSON and database writes are unavailable

For older installations with raw files in `data/person`, run
`node scripts/migrate-legacy-cache.ts` before rebuilding or pruning.

## Git Workflow

- **main**: Active development
- **release**: Push `main` to `release` to trigger GitHub Release workflow
- **Push pattern**: `git pull --rebase --autostash && git push`
- **Release**: `git push origin main:release`
- **Changelog**: `/cam` appends to `.changelog/NEXT.md`; `/release` finalizes it into a versioned file
- **Versioning**: Version in `package.json` reflects the last release. Do not bump during development — `/release` handles version bumps
- **Commit often**: After each feature or bug fix

## Code Guidelines

- ES modules (`"type": "module"`)
- Functional programming over classes
- No `try/catch` if avoidable
- No `window.alert`/`window.confirm` - use toast and modals
- Full URL paths for routes (no modals without deep links)
- DRY and YAGNI patterns
- Never use `pm2 kill` or `pm2 delete all`

## Key Files

| File | Purpose |
|------|---------|
| `server/src/lib/config.ts` | API credentials, rate limits |
| `server/src/lib/familysearch/transformer.js` | Transform API → person objects |
| `server/src/lib/postgres-writer.ts` | Rebuild PostgreSQL query data from JSON |
| `server/src/lib/graph/*.ts` | Path finding algorithms |
| `server/src/db/postgres-schema.sql` | PostgreSQL baseline schema |
| `server/src/db/postgres.service.ts` | PostgreSQL connection and migration service |
| `server/src/services/id-mapping.service.ts` | Canonical ↔ external ID lookup |
| `ecosystem.config.cjs` | PM2 configuration |

## Browser Automation

```bash
./.browser/start.sh                  # Start Chrome with CDP
# Default CDP port: 9920
# Profile: .browser/data/
```

Web UI: `/settings/browser` for connection, `/providers/genealogy` for logins.

## Notes

- Database has cyclic loops - use `--method=l` (longest path) to detect
- Keep server and browser-control listeners on localhost/private-network defaults; do not expose host controls through public relays
- Rate limiting built into API calls
- Credentials encrypted with AES-256-GCM in `data/credentials.json`
