# Development Roadmap

This document tracks all implemented and planned development phases.

## Status Legend

- ✅ Completed
- 🔄 In Progress
- 📋 Planned

---

## Phase 1: Shared Type Definitions ✅

**File:** `shared/src/index.ts`

Added types for:
- `VitalEvent` - Birth/death/burial with date, dateFormal, place, placeId
- `Person` - Enhanced with gender, living, birth/death/burial objects, occupations[], spouses[], alternateNames[], lastModified
- `PlatformReference` - Cross-platform linking (familysearch, wikipedia, findagrave, etc.)
- `PersonPhoto` - Photo with url, source, localPath, isPrimary
- `PersonDescription` - Description with text, source, language
- `PersonAugmentation` - Multi-platform augmentation record

---

## Phase 2: Enhanced Person Extraction ✅

**File:** `lib/json2person.js`

Now extracts:
- `alternateNames[]` - From AlsoKnownAs and non-preferred BirthName entries
- `gender` - male/female/unknown from GEDCOMX type
- `living` - Boolean flag
- `birth` - Object with date, dateFormal, place, placeId
- `death` - Object with date, dateFormal, place, placeId
- `burial` - Object with date, place
- `occupations[]` - All occupations AND titles (nobility)
- `spouses[]` - Spouse IDs from familiesAsParent
- `lastModified` - Most recent modification timestamp

Maintains backwards compatibility with computed fields: `lifespan`, `location`, `occupation`

---

## Phase 3: Database Rebuild Script ✅

**File:** `rebuild.js`

```bash
node rebuild DB_ID           # Rebuild specific database
node rebuild --all           # Rebuild all databases
```

---

## Phase 4: Augmentation Migration ✅

**File:** `server/src/services/augmentation.service.ts`

- Multi-platform support with `platforms[]` array
- Photos array with url, source, localPath, isPrimary
- Descriptions array with text, source, language
- Automatic migration of legacy Wikipedia-only augmentations
- Helper methods: `addPlatform()`, `addPhoto()`, `addDescription()`, `getPrimaryPhoto()`, etc.

---

## Phase 5: UI Updates ✅

- Gender badge (male/female)
- Alternate names list
- Separate Birth/Death/Burial cards
- All occupations as badges
- Spouses section with links
- Platform badges showing linked sources

---

## Phase 6: Multi-Provider Genealogy System ✅

The provider screen at `/providers/genealogy` uses the current scrape-provider API. The legacy genealogy provider registry and its `data/genealogy-providers.json` storage are retired; existing files are no longer read.

---

## Phase 7: Favorites & Sparse Family Tree ✅

- Mark people as favorites with notes
- Tag system (royalty, immigrant, revolutionary, founder, notable, etc.)
- Sparse tree visualization showing only favorites
- Generation skip labels on edges

**Routes:** `/favorites`, `/favorites/sparse-tree/:dbId`

---

## Phase 8: FamilySearch-Style Ancestry Tree ✅

- Paired father/mother cards with gender-colored borders
- Circular photos with fallback placeholders
- Click-to-expand lazy loading
- Horizontal layout with D3.js zoom/pan

**Routes:** `/tree/:dbId`, `/tree/:dbId/:personId`

---

## Phase 9: Browser-Based Provider System ✅

Replaced API-based system with browser scraping automation:

| Provider | Login URL |
|----------|-----------|
| FamilySearch | familysearch.org/auth/familysearch/login |
| Ancestry | ancestry.com/account/signin |
| 23AndMe | you.23andme.com/ |
| WikiTree | wikitree.com/wiki/Special:Userlogin |

**Scraper interface:** `server/src/services/scrapers/base.scraper.ts`

---

## Phase 10: Browser Scrape Options ✅

- Toggle browser scraping per provider
- Confirm browser login status
- Track login confirmation timestamps

---

## Phase 11: Browser Settings Page ✅

- CDP configuration (port, auto-connect)
- Browser process status
- Playwright connection management
- Launch browser from UI

**Route:** `/settings/browser`

---

## Phase 12: DRY Theme System ✅

- CSS variables for all colors
- Tailwind utilities (`text-app-*`, `bg-app-*`, etc.)
- Light/dark mode toggle
- Theme persistence in localStorage

---

## Phase 13: Provider Login Credentials ✅

- Encrypted credential storage (AES-256-GCM)
- Auto-login on session expiration
- Per-provider login selectors

**Storage:** `data/credentials.json`, `data/.credentials-key`

---

## Phase 14: SQLite Storage Layer ✅

PostgreSQL has since replaced SQLite ([#149](https://github.com/atomantic/SparseTree/issues/149)–[#155](https://github.com/atomantic/SparseTree/issues/155)). This phase introduced SQLite as the serving layer:

- Canonical ULID-based identities
- FTS5 full-text search
- Recursive CTEs for path finding
- Data migration framework
- Content-addressed blob storage

See [Architecture](./architecture.md) for details.

---

## Phase 15: Canonical ID Migration ✅

- 138,853 persons migrated with canonical ULIDs
- Dual-write indexer (JSON + SQLite)
- API routes accept both ULIDs and FamilySearch IDs
- Photos migrated to blob storage
- UI displays canonical IDs

### Sub-phases:
- 15.1: One-time data migration ✅
- 15.2: Dual-write indexer ✅
- 15.3: API route evolution ✅
- 15.4: Photo migration to blobs ✅
- 15.5: Client updates ✅
- 15.6: Expanded SQLite schema ✅

---

## Phase 16: Multi-Platform Sync ✅

- Provider cache under `data/provider-cache/{provider}/{externalId}.json`
- Side-by-side comparison with per-field "use this value" selection on the person page
- Upload of selected fields and photos to FamilySearch, with photo uploads to Ancestry
- Parent discovery that links provider IDs using name matching
- Indexer page with live progress and stop control

WikiTree is download-only. 23andMe downloads are not supported yet.

---

## Phase 17: Real-Time Event System (not pursued)

This phase planned to replace SSE with Socket.IO. Socket.IO was added and later removed in favor of synchronous API calls and the existing SSE streams, which support cancellation when the client disconnects.

---

## Phase 18: Tree Auditor ✅

- Breadth-first walk with pause, resume and cancel, persisted in PostgreSQL
- Checks for impossible dates, parent age conflicts, placeholder names, missing gender, orphaned edges, date, place or name mismatches, missing parents, and potential duplicates
- The Integrity page’s Coverage tab shows missing provider links
- Accept, reject and undo with a change log
- Audit dashboard with filters and a tree overlay

---

## Future Work

Scheduled work is tracked in [GitHub Issues](https://github.com/atomantic/SparseTree/issues). The ideas below are not scheduled.

- Add more provider scrapers (FindAGrave, Heritage, Geni)
- Improve 23AndMe scraper (canvas-based UI)
- Batch photo download
- Provider-specific search APIs
- Offline mode with sync
- GEDCOM-X format support
- Person merge workflow
