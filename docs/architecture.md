# Data Architecture

SparseTree keeps raw provider JSON as its source of truth and read fallback. PostgreSQL
stores normalized query data, local edits, relationships, enrichment, and audit state.
The explicit read-only local-data importer is the only SQLite use in supported
runtime tooling. It transfers user metadata from older installations. Integration
tests exercise database services against PostgreSQL.
See [PostgreSQL database](./development.md#postgresql-database) for setup, recovery,
backup, and write behavior.

## Three-Layer Data Model

```
┌─────────────────────────────────────────────────────────────────┐
│                     Layer 3: Local Overrides                    │
│  User edits that take precedence and survive provider re-sync   │
│                   (PostgreSQL: local_override)                  │
├─────────────────────────────────────────────────────────────────┤
│                    Layer 2: Normalized Data                     │
│    Extracted facts, relationships, life events in PostgreSQL    │
│         (person, life_event, note, parent_edge, etc.)           │
├─────────────────────────────────────────────────────────────────┤
│                     Layer 1: Raw Provider Cache                 │
│  Immutable API responses from FamilySearch, Ancestry, etc.      │
│          (data/provider-cache/familysearch/*.json)               │
└─────────────────────────────────────────────────────────────────┘
```

## Storage Layout

```
data/
├── db-{root}.json       # FamilySearch graph snapshots and GEDCOM imports
├── provider-cache/
│   └── familysearch/    # Raw FamilySearch API responses
│       └── {fsId}.json
├── photos/              # Downloaded person photos
├── blobs/               # Legacy content-addressed media storage (migration and purge cleanup only)
│   └── {hash[:2]}/
│       └── {hash}.{ext}
├── augment/             # Rich augmentation data (Wikipedia links, etc.)
│   └── {personId}.json  # Keyed by canonical ID
├── ai/                  # AI provider settings and run transcripts
│   ├── providers.json
│   └── runs/
├── favorites/           # Legacy JSON backups where present
├── credentials.json     # Encrypted provider credentials (git-ignored)
├── browser-config.json  # Browser automation settings
└── provider-config.json # Provider enable/disable settings
```

For older installations with raw files in `data/person`, run
`node scripts/migrate-legacy-cache.ts` before rebuilding or pruning.

## Identity Model

SparseTree uses **canonical ULIDs** as primary identifiers, with provider-specific IDs mapped via the `external_identity` table:

```
FamilySearch ID ──┐
Ancestry ID ──────┼──> external_identity ──> canonical ULID ──> person
WikiTree ID ──────┘
```

- **Canonical IDs**: 26-character ULIDs (e.g., `01HRJK7E8X...`) - owned by SparseTree
- **External IDs**: Provider-specific (e.g., FamilySearch `KWZJ-VKB`)
- **Bidirectional lookup**: API routes accept either format

## PostgreSQL Schema

Core query tables in PostgreSQL:

| Table | Purpose |
|-------|---------|
| `person` | Canonical person records (ULID primary key) |
| `external_identity` | Maps provider IDs to canonical IDs |
| `parent_edge` | Parent-child relationships |
| `spouse_edge` | Marriage relationships |
| `life_event` | All GEDCOM-X fact types (birth, death, occupation, military, titles, etc.) |
| `note` | Life sketches, stories, research notes |
| `local_override` | User edits that survive re-sync |
| `claim` | Extensible facts with provenance |
| `source_citation` | Sources from GEDCOM imports: title, author, publisher, repository and page. Each row belongs to a birth, death or burial (`entity_type = 'vital_event'`) or to the person (`entity_type = 'person'`). Importing the tree again replaces its rows |
| `database_info` | Root entries and metadata |
| `database_membership` | Which persons belong to which trees |
| `favorite` | Favorited persons with tags |
| `blob` / `media` | Content-addressed photo storage |
| `person_search` | GIN-indexed full-text search documents |

Baseline schema: `server/src/db/postgres-schema.sql`. The migration ledger applies
the baseline once and records checksums so modified applied migrations are detected.

## Life Event Types

SparseTree captures all GEDCOM-X standard fact types plus FamilySearch-specific extensions:

**Vital Events**: Birth, Death, Burial, Cremation, Christening, Baptism

**Religious**: Confirmation, Religion, Ordination, Bar/Bat Mitzvah

**Family**: Marriage, Divorce, Annulment, Adoption

**Occupation**: Occupation, Education, Retirement, Apprenticeship

**Military**: MilitaryService, MilitaryAward, MilitaryDischarge

**Residence**: Residence, Immigration, Emigration, Naturalization

**Legal**: Census, Will, Probate, LandTransaction, NationalId

**FamilySearch Custom**: TitleOfNobility, LifeSketch, CauseOfDeath, TribeName, Clan

## Computed Fields View

The `person_computed` view provides pre-calculated fields for AI-friendly search:

```sql
SELECT * FROM person_computed
WHERE age_at_death < 30
   OR title_of_nobility IS NOT NULL
   OR military_service LIKE '%general%';
```

Available computed fields:
- `age_at_death` - Calculated lifespan
- `child_count` - Number of known children
- `first_marriage_year` - Year of first marriage
- `age_at_first_marriage` - Age when first married
- `title_of_nobility` - Noble/royal titles
- `primary_occupation` - Main occupation
- `military_service` - Military service summary
- `has_life_sketch` - Boolean for biographical notes

## Data Sync Flow

### Download (Provider → SparseTree)

1. Fetch person from FamilySearch API
2. Store raw JSON in `data/provider-cache/familysearch/{fsId}.json`
3. Rebuild normalized PostgreSQL rows when `DATABASE_URL` is configured
4. Register external ID mapping
5. Save downloaded photos to `data/photos/`

### Local Edits

1. User makes edit in SparseTree UI
2. Edit stored in PostgreSQL's `local_override` table
3. UI shows override value, original preserved
4. Override survives re-download from provider

Use PostgreSQL's `person_effective`, `vital_event_effective`, and `claim_effective`
views for display, search, and calculations. For each vital event, the newest
edit wins separately for date and place. Without an edit, each field comes
from the highest-confidence nonempty source, with the lowest row ID breaking
ties. Provider comparisons and writes still use the underlying tables.

### Upload (SparseTree → Provider)

SparseTree can upload selected fields and photos to FamilySearch, and photos to Ancestry.
The user compares provider data, selects changes, and confirms the upload in SparseTree.
Browser automation then enters the selected changes and clicks Save on the provider site.
WikiTree upload is not supported.
