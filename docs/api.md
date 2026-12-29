# API Reference

Backend runs on port 6374 by default. SparseTree JSON endpoints use the envelope `{ success: boolean, data?: T, error?: string }`. The AI Toolkit endpoints under `/api/providers`, `/api/runs`, and `/api/prompts` return toolkit-specific JSON payloads. Explicitly documented file downloads and server-sent event (SSE) streams retain their native payloads, while `/api/health` returns its operational status object directly. Requests that do not match an `/api` endpoint return HTTP 404 with `{ success: false, error: "API route not found" }`.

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

## Additional Database Endpoints

| Method | Path | Description |
|--------|------|-------------|
| GET | `/api/health` | Get the server operational status and timestamp |
| POST | `/api/databases/:id/refresh` | Refresh the root's ancestor count |
| POST | `/api/databases/:id/calculate-generations` | Calculate the root's maximum generations |
| GET | `/api/databases/:id/stats` | Get tree statistics, including completeness, coverage, and distributions |
| GET | `/api/databases/:id/on-this-day` | Get ancestors with anniversaries on the requested date (defaults to today; accepts `month` and `day`) |

## Additional Person Endpoints

| Method | Path | Description |
|--------|------|-------------|
| GET | `/api/persons/:dbId/quick-search` | Search names in a database with `q` |
| POST | `/api/persons/:dbId/:personId/sync` | Refresh a person's FamilySearch data |
| GET | `/api/persons/:dbId/:personId/overrides` | List local overrides for a person |
| PUT | `/api/persons/:dbId/:personId/override` | Create or update a local override |
| DELETE | `/api/persons/:dbId/:personId/override` | Remove a local override |
| POST | `/api/persons/:dbId/:personId/claim` | Add a person claim |
| PUT | `/api/persons/:dbId/:personId/claim/:claimId` | Update a person claim |
| DELETE | `/api/persons/:dbId/:personId/claim/:claimId` | Remove a person claim |
| GET | `/api/persons/:dbId/:personId/claims` | List claims for a person |
| POST | `/api/persons/:dbId/:personId/use-photo/:provider` | Use the selected provider photo for a person |
| POST | `/api/persons/:dbId/:personId/use-parent` | Use a provider parent for the person |
| PUT | `/api/persons/:dbId/:personId/use-field` | Use a provider value for a person field |
| POST | `/api/persons/:dbId/:personId/link-relationship` | Link a relative to the person |
| DELETE | `/api/persons/:dbId/:personId/unlink-relationship` | Remove a relative link from the person |

## Additional Browser Endpoints

| Method | Path | Description |
|--------|------|-------------|
| POST | `/api/browser/navigate` | Navigate the connected browser to a URL |
| POST | `/api/browser/login` | Open the provider login page in the browser |
| GET | `/api/browser/scrape/:personId` | Get the browser scrape result for a person |
| POST | `/api/browser/scrape/:personId` | Start a browser scrape for a person |
| GET | `/api/browser/scraped/:personId` | Check whether a person has scraped data |
| GET | `/api/browser/photos/:personId` | List locally saved browser photos for a person |
| GET | `/api/browser/photos/:personId/exists` | Check whether a browser photo exists for a person |

## Additional Augmentation Endpoints

| Method | Path | Description |
|--------|------|-------------|
| GET | `/api/augment/:personId/wiki-photo` | Get the person's Wikipedia photo |
| GET | `/api/augment/:personId/wiki-photo/exists` | Check whether the Wikipedia photo exists locally |
| GET | `/api/augment/:personId/ancestry-photo` | Get the person's Ancestry photo |
| GET | `/api/augment/:personId/ancestry-photo/exists` | Check whether the Ancestry photo exists locally |
| GET | `/api/augment/:personId/wikitree-photo` | Get the person's WikiTree photo |
| GET | `/api/augment/:personId/wikitree-photo/exists` | Check whether the WikiTree photo exists locally |
| GET | `/api/augment/:personId/familysearch-photo` | Get the person's FamilySearch photo |
| GET | `/api/augment/:personId/familysearch-photo/exists` | Check whether the FamilySearch photo exists locally |
| POST | `/api/augment/:personId/linkedin` | Link a LinkedIn profile to a person |
| GET | `/api/augment/:personId/linkedin-photo` | Get the person's LinkedIn photo |
| GET | `/api/augment/:personId/linkedin-photo/exists` | Check whether the LinkedIn photo exists locally |

## Additional Provider Endpoints

| Method | Path | Description |
|--------|------|-------------|
| POST | `/api/scrape-providers/:provider/toggle-browser-scrape` | Enable or disable browser scraping for a provider |
| POST | `/api/scrape-providers/:provider/confirm-browser-login` | Confirm the provider login completed in the browser |
| POST | `/api/scrape-providers/check-all-sessions` | Check login sessions for all providers |
| POST | `/api/scrape-providers/:provider/default-tree` | Set the provider's default tree |
| PUT | `/api/scrape-providers/:provider/rate-limit` | Update a provider's request rate limit |
| GET | `/api/scrape-providers/:provider/scrape/:personId` | Get cached scrape data for a person |

## Additional AI Discovery Endpoints

| Method | Path | Description |
|--------|------|-------------|
| POST | `/api/ai-discovery/:dbId/apply` | Apply one selected discovery suggestion |
| POST | `/api/ai-discovery/:dbId/apply-batch` | Apply a batch of discovery suggestions |
| POST | `/api/ai-discovery/:dbId/dismiss` | Dismiss one discovery suggestion |
| POST | `/api/ai-discovery/:dbId/dismiss-batch` | Dismiss a batch of discovery suggestions |
| GET | `/api/ai-discovery/:dbId/dismissed` | List dismissed suggestions for a database |
| DELETE | `/api/ai-discovery/:dbId/dismissed/:personId` | Restore a dismissed suggestion |
| DELETE | `/api/ai-discovery/:dbId/dismissed` | Clear dismissed suggestions for a database |
| GET | `/api/ai-discovery/debug/runs` | List AI discovery runs for debugging |
| GET | `/api/ai-discovery/debug/runs/:runId` | Get an AI discovery run for debugging |

## Test Runner

| Method | Path | Description |
|--------|------|-------------|
| GET | `/api/test-runner/status` | Get the current test run status |
| GET | `/api/test-runner/reports` | Check which test reports exist |
| POST | `/api/test-runner/run/:type` | Start a `unit` or `code-coverage` test run |
| POST | `/api/test-runner/stop` | Stop the current test run |
| GET | `/api/test-runner/events` | SSE: Test output and progress |

Test runner endpoints are disabled in production.

## Integrity

| Method | Path | Description |
|--------|------|-------------|
| GET | `/api/integrity/:dbId` | Get database integrity summary |
| GET | `/api/integrity/:dbId/coverage` | Get data coverage issues |
| GET | `/api/integrity/:dbId/parents` | Get parent-link integrity issues |
| GET | `/api/integrity/:dbId/orphans` | Get orphaned people |
| GET | `/api/integrity/:dbId/stale` | Get stale provider records |
| POST | `/api/integrity/:dbId/discover-all` | Start discovering all missing ancestors |
| GET | `/api/integrity/:dbId/discover-all/events` | SSE: Bulk ancestor discovery progress |
| POST | `/api/integrity/:dbId/discover-all/cancel` | Cancel bulk ancestor discovery |

## Ancestry Hints and Updates

| Method | Path | Description |
|--------|------|-------------|
| POST | `/api/ancestry-hints/:dbId/:personId` | Find Ancestry hints for a person |
| GET | `/api/ancestry-update/status` | Get ancestry update status |
| GET | `/api/ancestry-update/:dbId/events` | SSE: Ancestry update progress |
| POST | `/api/ancestry-update/:dbId/cancel` | Cancel an ancestry update |
| GET | `/api/ancestry-update/:dbId/validate/:personId` | Validate a person's ancestry update data |

## Map

| Method | Path | Description |
|--------|------|-------------|
| GET | `/api/map/geocode/stats` | Get geocoding cache statistics |
| POST | `/api/map/geocode/reset-not-found` | Reset failed geocoding entries for retry |
| GET | `/api/map/geocode/stream` | SSE: Batch geocoding progress; requires the `dbId` query parameter |
| GET | `/api/map/:dbId/sparse` | Get map data for a database's sparse tree |
| GET | `/api/map/:dbId/:personId` | Get ancestry map data for a person; accepts `depth` |

## Audit

| Method | Path | Description |
|--------|------|-------------|
| POST | `/api/audit/:dbId/start` | Start a tree audit |
| POST | `/api/audit/:dbId/:runId/pause` | Pause an audit run |
| POST | `/api/audit/:dbId/:runId/resume` | Resume an audit run |
| POST | `/api/audit/:dbId/:runId/cancel` | Cancel an audit run |
| GET | `/api/audit/:dbId/events` | SSE: Audit progress |
| POST | `/api/audit/:dbId/path-audit` | Start a path audit |
| GET | `/api/audit/:dbId/issue-overlay` | Get audit issues keyed by person |
| GET | `/api/audit/:dbId/config` | Get audit configuration |
| GET | `/api/audit/:dbId/runs` | List audit runs |
| GET | `/api/audit/:dbId/issues` | List audit issues |
| GET | `/api/audit/:dbId/issues/:issueId` | Get an audit issue |
| POST | `/api/audit/:dbId/issues/accept` | Accept a batch of audit issues |
| POST | `/api/audit/:dbId/issues/reject` | Reject a batch of audit issues |
| POST | `/api/audit/:dbId/issues/:issueId/accept` | Accept one audit issue |
| POST | `/api/audit/:dbId/issues/:issueId/reject` | Reject one audit issue |
| GET | `/api/audit/:dbId/changes` | List audit changes that can be undone |
| POST | `/api/audit/:dbId/changes/:changeId/undo` | Undo an audit change |
| GET | `/api/audit/:dbId/:runId` | Get an audit run |

## Deaths

| Method | Path | Description |
|--------|------|-------------|
| GET | `/api/deaths` | List or search death records; accepts `q`, `unusual`, `dbId`, `limit`, and `offset` |
| GET | `/api/deaths/keywords` | List death keywords |
| POST | `/api/deaths/keywords` | Add a death keyword |
| DELETE | `/api/deaths/keywords/:keyword` | Remove a death keyword |
| GET | `/api/deaths/:personId` | Get a person's death information |
| PATCH | `/api/deaths/:personId` | Update a person's death information |

## AI Toolkit Providers

These endpoints are mounted by the AI Toolkit and return toolkit-specific JSON payloads.

| Method | Path | Description |
|--------|------|-------------|
| GET | `/api/providers` | List configured AI providers |
| GET | `/api/providers/active` | Get the active AI provider |
| PUT | `/api/providers/active` | Set the active AI provider |
| GET | `/api/providers/samples` | List sample providers not yet configured |
| GET | `/api/providers/:id` | Get an AI provider |
| POST | `/api/providers` | Create an AI provider |
| PUT | `/api/providers/:id` | Update an AI provider |
| DELETE | `/api/providers/:id` | Delete an AI provider |
| POST | `/api/providers/:id/test` | Test AI provider connectivity |
| POST | `/api/providers/:id/refresh-models` | Refresh models for an API provider |
| GET | `/api/providers/status` | Mounted status-list route is currently shadowed by `/api/providers/:id` and returns 404; tracked in #359 |
| GET | `/api/providers/status/:id` | Get status for an AI provider |
| POST | `/api/providers/status/:id/recover` | Mark an AI provider as available |
| POST | `/api/providers/status/:id/usage-limit` | Mark an AI provider as at its usage limit |
| POST | `/api/providers/status/:id/rate-limit` | Mark an AI provider as rate limited |

## AI Toolkit Runs

| Method | Path | Description |
|--------|------|-------------|
| GET | `/api/runs` | List AI runs; accepts `limit`, `offset`, and `source` |
| POST | `/api/runs` | Start an AI run |
| GET | `/api/runs/:id` | Get AI run metadata and active status |
| GET | `/api/runs/:id/output` | Get AI run output as plain text |
| GET | `/api/runs/:id/prompt` | Get the AI run prompt as plain text |
| POST | `/api/runs/:id/stop` | Stop an active AI run |
| DELETE | `/api/runs/:id` | Delete an AI run |
| DELETE | `/api/runs` | Delete failed AI runs with `filter=failed` |

## AI Toolkit Prompts

| Method | Path | Description |
|--------|------|-------------|
| GET | `/api/prompts/stages` | List prompt stages |
| GET | `/api/prompts/stages/:name` | Get a prompt stage and template |
| PUT | `/api/prompts/stages/:name` | Update a prompt stage configuration or template |
| POST | `/api/prompts/stages/:name/preview` | Preview a prompt stage with supplied test data |
| GET | `/api/prompts/variables` | List prompt variables |
| GET | `/api/prompts/variables/:key` | Get a prompt variable |
| POST | `/api/prompts/variables` | Create a prompt variable |
| PUT | `/api/prompts/variables/:key` | Update a prompt variable |
| DELETE | `/api/prompts/variables/:key` | Delete a prompt variable |
