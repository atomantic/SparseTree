# API Reference

Backend runs on port 6374 by default. Application JSON endpoints use the envelope `{ success: boolean, data?: T, error?: string }`. Explicitly documented file downloads and server-sent event (SSE) streams retain their native payloads, while `/api/health` returns its operational status object directly. Requests that do not match an `/api` endpoint return HTTP 404 with `{ success: false, error: "API route not found" }`.

## Databases (Roots)

| Method | Path | Description |
|--------|------|-------------|
| GET | `/api/databases` | List all root databases |
| POST | `/api/databases` | Create root from person ID |
| GET | `/api/databases/:id` | Get database info |
| PUT | `/api/databases/:id` | Update database (max generations) |
| DELETE | `/api/databases/:id` | Delete database |

## Persons

| Method | Path | Description |
|--------|------|-------------|
| GET | `/api/persons/:dbId` | List persons (paginated) |
| GET | `/api/persons/:dbId/:personId` | Get person details |
| GET | `/api/persons/:dbId/:personId/family` | Get person details, available relatives keyed by relationship ID, and local photo availability |
| GET | `/api/persons/:dbId/:personId/tree` | Get tree data for D3 |
| GET | `/api/persons/:dbId/:personId/identities` | Get external IDs |
| POST | `/api/persons/:dbId/:personId/link` | Link external identity |

## Search

| Method | Path | Description |
|--------|------|-------------|
| GET | `/api/search/:dbId` | Search with filters |

**Query params:** `q`, `location`, `occupation`, `birthAfter`, `birthBefore`, `page`, `limit`

## Path Finding

| Method | Path | Description |
|--------|------|-------------|
| POST | `/api/path/:dbId` | Find path between two people |

**Body:** `{ source, target, method: 'shortest' | 'longest' | 'random' }`

## Ancestry Tree

| Method | Path | Description |
|--------|------|-------------|
| GET | `/api/ancestry-tree/:dbId/:personId` | Get ancestry tree (4 gen default) |
| POST | `/api/ancestry-tree/:dbId/expand` | Expand specific parents |

## Favorites

| Method | Path | Description |
|--------|------|-------------|
| GET | `/api/favorites` | List all favorites |
| GET | `/api/favorites/tags` | Get all tags |
| GET | `/api/favorites/in-database/:dbId` | Get favorites in database |
| GET | `/api/favorites/sparse-tree/:dbId` | Get sparse tree data |

### Database-Scoped Favorites

| Method | Path | Description |
|--------|------|-------------|
| GET | `/api/favorites/db/:dbId` | List favorites in database |
| GET | `/api/favorites/db/:dbId/:personId` | Get favorite status |
| POST | `/api/favorites/db/:dbId/:personId` | Mark as favorite |
| PUT | `/api/favorites/db/:dbId/:personId` | Update favorite |
| DELETE | `/api/favorites/db/:dbId/:personId` | Remove from favorites |
| GET | `/api/favorites/db/:dbId/tags` | Get tags for database |
| GET | `/api/favorites/db/:dbId/sparse-tree` | Get sparse tree data |

## AI Discovery

| Method | Path | Description |
|--------|------|-------------|
| POST | `/api/ai-discovery/:dbId/quick` | Analyze a small ancestor sample synchronously |
| POST | `/api/ai-discovery/:dbId/start` | Start one bounded background discovery run for this database |
| POST | `/api/ai-discovery/:dbId/cancel` | Cancel the active background discovery run |
| GET | `/api/ai-discovery/progress/:runId` | Get background discovery progress |

`POST /api/ai-discovery/:dbId/start` accepts optional `{ batchSize, maxPersons }` values. Both must be positive integers; `batchSize` is capped at 100 and `maxPersons` at 1000. Defaults are 50 and 500 respectively. A second active run for the same database returns `409` with the active run ID.

## Augmentation

| Method | Path | Description |
|--------|------|-------------|
| GET | `/api/augment/:personId` | Get augmentation data |
| PUT | `/api/augment/:personId` | Update augmentation |
| POST | `/api/augment/:personId/wikipedia` | Link Wikipedia |
| POST | `/api/augment/:personId/ancestry` | Link Ancestry |
| POST | `/api/augment/:personId/wikitree` | Link WikiTree |
| POST | `/api/augment/:personId/provider-link` | Link to any provider |
| GET | `/api/augment/:personId/provider-links` | Get all provider links |
| DELETE | `/api/augment/:personId/provider-link/:providerId` | Unlink provider |
| POST | `/api/augment/:personId/fetch-photo/:platform` | Fetch photo from platform |

## Browser Automation

| Method | Path | Description |
|--------|------|-------------|
| GET | `/api/browser/status` | Get browser status |
| GET | `/api/browser/config` | Get browser config |
| PUT | `/api/browser/config` | Update browser config |
| POST | `/api/browser/connect` | Connect to CDP |
| POST | `/api/browser/disconnect` | Disconnect from CDP |
| POST | `/api/browser/launch` | Launch browser process |
| GET | `/api/browser/running` | Check if browser running |
| GET | `/api/browser/events` | SSE: Browser status updates |

## Providers

| Method | Path | Description |
|--------|------|-------------|
| GET | `/api/scrape-providers` | List all providers |
| GET | `/api/scrape-providers/:provider` | Get provider config |
| PUT | `/api/scrape-providers/:provider` | Update provider config |
| POST | `/api/scrape-providers/:provider/toggle` | Enable/disable |
| POST | `/api/scrape-providers/:provider/check-session` | Check login status |
| POST | `/api/scrape-providers/:provider/login` | Open login page |
| POST | `/api/scrape-providers/:provider/login-google` | Open Google SSO (FS only) |
| GET | `/api/scrape-providers/:provider/trees` | List available trees |
| POST | `/api/scrape-providers/:provider/scrape/:personId` | Scrape person |

### Provider Credentials

| Method | Path | Description |
|--------|------|-------------|
| POST | `/api/scrape-providers/:provider/credentials` | Save credentials |
| GET | `/api/scrape-providers/:provider/credentials` | Get status (no password) |
| DELETE | `/api/scrape-providers/:provider/credentials` | Delete credentials |
| POST | `/api/scrape-providers/:provider/toggle-auto-login` | Toggle auto-login |
| POST | `/api/scrape-providers/:provider/auto-login` | Trigger login attempt |

## GEDCOM

| Method | Path | Description |
|--------|------|-------------|
| GET | `/api/gedcom/export/:dbId` | Download GEDCOM file; `?includeLiving=true` includes details of possibly living people |
| POST | `/api/gedcom/import` | Import GEDCOM |
| POST | `/api/gedcom/validate` | Validate GEDCOM |
| POST | `/api/gedcom/preview` | Preview GEDCOM contents |

By default, the export writes each possibly living person as `Living` with only sex and family links. A person is possibly living if marked living, or born within the last 110 years with no death or burial record.

## Sync

| Method | Path | Description |
|--------|------|-------------|
| GET | `/api/sync/:dbId/:personId/multi-platform-compare` | Compare person data across linked providers |
| POST | `/api/sync/:dbId/:personId/refresh-provider/:provider` | Refresh the specified provider's cache |
| GET | `/api/sync/:dbId/:personId/compare-for-upload` | Compare local data with FamilySearch for upload |
| POST | `/api/sync/:dbId/:personId/refresh-from-familysearch` | Refresh from the FamilySearch API |
| POST | `/api/sync/:dbId/:personId/upload-to-familysearch` | Upload selected fields to FamilySearch |
| GET | `/api/sync/:dbId/:personId/compare-for-ancestry-upload` | Compare the local photo with Ancestry for upload |
| POST | `/api/sync/:dbId/:personId/upload-to-ancestry` | Upload the selected photo to Ancestry |

## Indexer

| Method | Path | Description |
|--------|------|-------------|
| GET | `/api/indexer/status` | Get indexer status |
| POST | `/api/indexer/start` | Start indexing |
| POST | `/api/indexer/stop` | Stop indexing |
| GET | `/api/indexer/events` | SSE: Indexer progress |

## Export

| Method | Path | Description |
|--------|------|-------------|
| GET | `/api/export/:dbId/tsv` | Download as TSV |
| GET | `/api/export/:dbId/json` | Download as JSON |

## Guided verification

Open **Verification Queue** in a database's sidebar section, or go to
`/verify/:dbId`. Review the root (generation 0) and its ancestors in breadth-first
order. Each person is followed by their parent links. Confirm, Reject, or Needs
research saves an optional note and advances the queue. Reject records the
decision. To remove a link, edit the relationship on the person page. With a decision button focused, keys
`1`–`4` select Confirm, Reject, Needs research, or Skip. The queue resumes with
the first undecided subject when reopened, including any subjects skipped during
the previous visit. The **Decided** section shows saved notes and dates,
starting with **Needs research**. **Review again** clears the saved decision
and returns the subject to the queue if the person or link is still in the tree.

| Method | Endpoint | Behavior |
|--------|----------|----------|
| GET | `/api/verify/:dbId/next` | Next undecided subject with vitals, relatives and open audit issues, or `null`. Pass the item's `cursor` as `after` to skip past it for the current visit. Add `progress=true` to get `{ item, progress }` in one snapshot. |
| GET | `/api/verify/:dbId/progress` | Generation rows with `generation`, `decided` and `total` counts. |
| GET | `/api/verify/:dbId/decisions?decision=needs_research` | Filter saved decisions by `needs_research`, `rejected` or `confirmed`. Returns up to 500 rows, newest first, with `decisionId`, `subject`, `personName`, `parentName`, `decision`, `note` and ISO `decidedAt`. Includes saved parent-link decisions after the link is removed. |
| PUT | `/api/verify/:dbId/decisions` | Save or replace a decision and optional `note` of up to 4,000 characters. |
| DELETE | `/api/verify/:dbId/decisions` | Clear a decision using the same subject fields in the JSON body. |

The subject fields are `subjectType: "person"` with `personId`, or
`subjectType: "parent_edge"` with child `personId` and `parentId`. The accepted
`decision` values are `confirmed`, `rejected` and `needs_research`. Each counts
toward decided progress. Decisions require an indexed PostgreSQL tree and
survive provider rebuilds. A parent link that returns after being removed retains
its previous decision while its canonical people are retained. Deleting a
canonical person also clears decisions about that person and their links.
