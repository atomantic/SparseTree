# Unreleased Changes

- **[issue-364] Pan and zoom family trees without D3** — All four tree views share mouse and touch navigation. Sparse-tree cards open from the keyboard, and the vertical view gains a reset control.

- **[issue-365] Draw the migration map without Leaflet** — Explore the same light and dark maps with shared pan and zoom controls, keyboard-accessible ancestor markers, and person details.

- **[issue-367] Replace react-hot-toast with a local notifier** — Toasts keep their durations, IDs, hover pause, theme colors, and screen reader announcements without react-hot-toast or goober.

- **[issue-431] Keep the full tree when refreshing fewer generations** — Max Gens limits the refresh and keeps previously saved people in JSON and PostgreSQL.

- **[issue-449] Keep local people linked when FamilySearch merges records** — Downloads keep the retired ID as an alias, so rebuilds preserve edits and favorites and links use the surviving ID. Downloads and scrapes stop when the surviving ID belongs to another local person.

- **[issue-441] Preserve person IDs when moving to PostgreSQL** — The first rebuild reuses IDs from the old SQLite database so bookmarked person pages, saved photos, and augmentation files still work.

- **[issue-369] Replace Express with a Node HTTP router** — API routing, request bodies, and UI asset delivery use Node.js directly, preserving authorization, timeouts, and live progress streams.

- **[issue-405] Simplify Ancestry update progress and hint processing** — Progress events share a common format, and Ancestry hint processing checks for cancellation before clicks, navigation, and waits.

- **[issue-368] Replace React Router with local navigation** — SparseTree uses browser history and an app-specific route matcher, preserving deep links, filters, focus, and Back and Forward navigation.
- **[issue-426] Clear tree-scoped page results when switching trees** — Search, Find Path, and Data Integrity remount for a different tree, clearing results while preserving state across tabs within the same tree.

- **[issue-419] Load more ancestors in Focus view** — Focus navigation fetches a person's parents when reaching the loaded generation limit and shows a loading state until they arrive.

- **[issue-410] Remove unused code** — Deleted unused components, service methods, shared types, and test helpers while keeping the types still used by the person page.

- **[issue-408] Verify API service behavior on PostgreSQL** — Route tests check validation and parameter forwarding with simple stubs. The PostgreSQL suite covers search, favorites, trees, and relationship persistence. Removed the in-memory SQLite test harness.

- **[issue-360] Replace small dependencies with Node built-ins** — CLI parsing, terminal colors, ULID generation, CORS handling, SQLite test storage, and route input checks now use Node APIs or local validation, removing the six direct packages and their type packages.
- **[issue-391] Show failed searches clearly** — Search errors announce the failure, clear earlier results, and offer a retry with the same filters.
- **[issue-400] Keep FamilySearch photos on the selected person** — Portrait lookup now checks only the person's portrait control and header. Previously saved photos may be wrong; review identical `*-familysearch.*` files belonging to two people.
- **[issue-413] Keep indexing controls in sync when stopping** — Stop works while connecting to the browser, and Start stays disabled until the previous job has stopped.

- **[issue-390] Skip parent links when names conflict** — Bulk discovery leaves parents with two known, mismatching names unlinked and lists each child and both parent names in Integrity.
- **[issue-370] Remove incorrect family links** — The person page lets you remove a parent, spouse, or child after confirmation. The people stay in the tree, and rebuilding from provider data respects the removal.

- **[issue-422] Keep people from repeating in Find Path** — Shortest, Longest, and Random skip shared ancestors whose two lines would visit the same person twice.
- **[issue-425] Refresh the sidebar after tree changes** — Removing a root, finishing or stopping indexing, or importing a GEDCOM tree updates the sidebar immediately.
- **[issue-430] Include shared ancestors within the generation limit** — A shorter route to an ancestor can uncover more of their parents without fetching the ancestor again.
- **[issue-432] Recover from page rendering errors** — A page drawing failure keeps the sidebar available and offers reload or dashboard navigation; switching pages clears the error.
- **[issue-433] Isolate FamilySearch downloads and uploads** — Each operation uses and closes its own browser tab, so concurrent operations keep the right person open and leave your existing tabs alone.
- **[issue-458] Match places before uploading to FamilySearch** — Birth and death uploads use the first suggestion that contains every requested place part. If suggestions are available and none match, the place is left unsaved.
- **[issue-444] Continue legacy import past orphaned edits** — PostgreSQL imports preserve the remaining local data and report edits whose old event or claim row is missing, including during dry runs.

- **[issue-376] Filter audit findings by person** — Tree Auditor badges and person pages show the person's findings even when the tree has more than 500 issues.
- **[issue-424] Open the current tree in the sidebar** — Tree-scoped pages expand their matching sidebar section for current tree IDs.
- **[issue-436] Survive PostgreSQL connection loss** — A dropped connection during a save or tree audit no longer exits the server.
- **[issue-445] Recover backups into a fresh database** — Restore instructions now avoid mixing schemas and apply pending migrations before checking recovered data.

- **[issue-388] Report ignored search filters** — JSON-only searches now say when Has photo or Generations Away was not applied.

- **[issue-375] Remove retired Tree Auditor options** — Configure the depth limit and filter by checks and statuses the auditor produces. See missing provider links in Integrity → Coverage. Paused audits can still resume.

- **[issue-355] Reload person data after reverting edits** — Reverting a name, birth date, or death date reloads the person so the original value appears immediately.

- **[issue-359] Replace the AI toolkit runner** — AI discovery and prompt runs handle split streaming replies, recover from rate limits on the selected provider, and pass prompts directly to CLI providers. Provider responses report whether a key is saved.
- **[issue-373] Audit controls work immediately after starting a run** — Pause and Cancel use the new run ID as soon as it appears in run history; pausing and resuming refreshes the controls without a page reload.
- **[issue-398] Attribute imported facts to GEDCOM** — New imports record GEDCOM as the fact source. The database upgrade corrects older rows for people with GEDCOM identities and no FamilySearch identity while preserving local edits.
- **[issue-411] Share favorites list components** — Both favorites pages use the same cards, filters, empty state, and pagination while keeping their tree-specific controls.

- **[issue-399] Remove unused code** — Deleted unused exports, helpers, the ancestry card component, and obsolete fact type constants.

- **[issue-371] Remember tree audit decisions** — Repeat tree and path audits skip open, rejected, and dismissed findings with the same description. Audit runs report how many new issues they added, and the database upgrade removes repeated open copies while keeping review history.

- **[issue-382] Register WikiTree links for parent discovery** — Linking a WikiTree profile now records its external identity, and PostgreSQL backfills previously saved WikiTree links.

- **[issue-381] Change or remove provider links** — Replace or remove Ancestry, WikiTree, Wikipedia, and LinkedIn links from the person page. Removing a link keeps downloaded photos.

- **[issue-397] Show causes of death for imported GEDCOM trees** — Death searches now resolve a tree's root person ID to its stored database ID, so GEDCOM tree membership is applied correctly.

- **[issue-330] Improve status text contrast in light theme** — Audit, integrity, ancestry update, provider comparison, edit, and favorite labels use theme-aware or paired light/dark text colors.

- **[issue-335] Give app fields accessible names** — Form controls have accessible names that describe their purpose, and visible labels focus their fields.

- **[issue-387] Show and retry places the map could not find** — Migration maps list failed place names and let users reset them for another geocoding attempt.

- **[issue-378] Remove inaccurate UI promises** — Path Audit now asks for a person ID, and Ancestry Update no longer suggests it will create records.

- **[issue-348] Provider photo replacements show the new image** — Choosing or refreshing a provider photo removes the stale primary or provider cache file with the other extension only after the replacement succeeds.

- **[issue-336] Person page controls have clear accessible names** — Edit, save, cancel, revert, provider-use, add, and audit actions identify their field or finding; the person name and family sections are headings, and invalid dates are announced.

- **[issue-417] Show newly loaded ancestors in Columns view** — Expanding a branch reveals new generations and updates the loaded depth. The visible-generation controls can hide and restore columns.

- **[issue-418] Make horizontal generation controls work** — The horizontal pedigree starts at the loaded depth, limits visible ancestors to the selected generation count, and updates when more ancestors load.

- **[issue-427] Search pagination keeps submitted filters** — Next and Previous keep browsing the same results while you edit the fields. Search and Enter apply the edits from page 1.

- **[issue-421] Missing trees show an error** — Opening a missing tree offers a way back to the dashboard, and opening another tree starts a fresh load.
- **[issue-439] Cancel Ancestry updates from another tab** — Opening the update page for the same tree shows the running update and enables Cancel.

- **[issue-415] Load ancestors in tree views** — Horizontal, vertical, and columns views show newly loaded ancestors on the selected branch, including trees with a missing parent.

- **[issue-339] Users can remove added aliases and occupations** — Local claims are highlighted and show a remove button; provider claims remain read-only.

- **[issue-428] Keep Causes of Death results in sync with the search** — Late responses are ignored, and typing no longer adds browser history entries.

- **[issue-414] Keep the vertical tree visible when branches share ancestors** — Closing shared branches keeps the tree on screen and lets you reopen those branches.

- **[issue-393] Preserve saved trees during a rebuild** — Rebuild uses the FamilySearch provider cache, keeps people whose raw records are missing, and skips GEDCOM trees. Run `node scripts/migrate-legacy-cache.ts` first if raw records are still in `data/person`.

## Privacy

- **[issue-317] Remove AI discovery transcripts after runs finish** — Successful, failed, cancelled, and timed-out AI discovery runs now remove their saved transcripts unless AI debug mode is enabled. Existing transcripts in `data/ai/runs/` can be deleted by hand.

- **[issue-385] Restore dismissed AI suggestions** — The AI Discovery start view lists dismissed people with their reason and date, and lets users restore one or all after confirmation. Restored people can be suggested again in a later run.

- **[issue-316] Personal data stays out of server logs** — Server logs now omit provider sign-in queries, saved usernames, and family details from provider and search diagnostics. Indexer output remains available in the app. Run `pm2 flush sparsetree-server` to clear existing server logs.

## Development setup

- **[issue-363] Require Node.js 22.18 or newer** — Updated setup guidance, declared the root package engine requirement, and corrected the release workflow Node.js step label.

## Browser automation

- **[issue-402] Download the FamilySearch portrait without reading page facts** — Download refreshes facts through the FamilySearch API and uses the browser to look for the portrait.

- **[issue-384] Apply saved provider delays** — Discover All and Ancestry hint processing now use the delay ranges in `data/provider-config.json`. Obsolete provider settings are ignored.

- **[issue-379] Respect provider auto-login settings** — Background jobs need auto-login enabled to sign in when a provider session expires. Existing sessions and the Providers page’s Login Now actions still work with auto-login off.

- **[issue-403] Report Ancestry hints that could not be saved** — Hint counts include confirmed saves, and the person page shows the first failure even when other hints were saved.

- **[issue-456] Ancestry name uploads preserve known surnames** — Quick Edit uses the existing surname to split names and reports an error when the split is ambiguous.

- SparseTree now reuses an already-running shared browser (e.g. PortOS's Chrome on CDP port 5556) instead of always launching its own. When a shared browser is reachable it connects to that one and skips starting a second Chrome process; it only launches its own browser (port 9920) as a fallback when no shared browser is found. The Browser settings page shows whether the active browser is "Shared" or "Own", and the shared ports / preference are configurable.

## App launch

- **[issue-452] Updates work without PostgreSQL** — The updater skips schema migrations when `DATABASE_URL` is unset or empty and continues to the restart step.

- Starting the app (via `pm2 start` or `./update.sh`) now automatically opens the SparseTree UI in a browser tab once the dev server is ready, so you no longer have to remember and type the local URL.

## Data storage resilience

- **[issue-412] Preserve trees when indexing stops or FamilySearch fails** — Indexing falls back to saved records after failed requests and finishes from disk after Stop or session expiration. The Indexer reports an expired session and prompts you to log in again.

- **[issue-394] Keep mothers in the correct position when the father is unknown** — FamilySearch imports, ancestry trees, provider comparisons, and GEDCOM exports now preserve the mother's role. The database upgrade also corrects lone FamilySearch father links to female parents.

- **[issue-353] Confirm before replacing a tree with a GEDCOM import** — Importing under a name that resolves to an existing tree now asks before replacing it. Change the name to import a separate tree, or confirm replacement when importing a newer export of the same file.

- **[issue-455] Preserve original photos during FamilySearch downloads** — A completed download replaces the FamilySearch cache entry without overwriting the uploaded source photo. Failed downloads preserve existing photos, and uploads replace broken cache links.
- **[issue-438] Resume interrupted tree audits after a server restart** — Interrupted audits return to their last saved checkpoint, and pending cancellations are finalized when the server starts.

- **[issue-150] PostgreSQL core reads with JSON fallback** — Database browsing, person loads, generations, and statistics now use the rebuilt PostgreSQL store, fall back to JSON during outages, and preserve source data when database cleanup cannot complete.
- The app now falls back to reading family-tree data from JSON files when the SQLite database driver can't be loaded, instead of every page failing to load. Previously a missing/incompatible native SQLite binary caused all data endpoints (and avatars on the dashboard and sidebar) to return errors.

## Internal

- **[issue-404] Test production page readers** — Scraper tests run the Ancestry and FamilySearch readers on synthetic pages. Removed the unused mock selector checks and the coverage upload that had no generated report.

- **[issue-461] Test FamilySearch and Ancestry uploads** — Offline browser tests check submitted names, dates, and places. PostgreSQL tests verify the upload comparison after local edits and for living people.

- **[issue-463] Smoke-test every application page in CI** — Replaced the old browser suite with mocked route rendering tests and removed the obsolete E2E and handwritten feature coverage reports (#409).

- **[issue-152] PostgreSQL relationships and identities** — Family navigation, provider links, integrity checks, and migration maps now use PostgreSQL, with atomic relationship creation and awaited identity updates.

- **[issue-151] PostgreSQL person search** — Full and quick search now use indexed PostgreSQL documents, preserve alphabetical prefix results and filters, refresh on person/claim edits, and use JSON reads during query-store outages.

- **[issue-149] PostgreSQL JSON rebuild writer** — Family-tree JSON can now populate the staged PostgreSQL query store transactionally and idempotently while preserving canonical identities and leaving SQLite available during migration.
- **[issue-148] PostgreSQL query-store foundation** — Added a packaged PostgreSQL schema and lazy async connection layer with transactional initialization, health checks, and named parameters, while leaving the current SQLite/JSON runtime unchanged until the staged migration completes.
- Provider comparison cards no longer emit an invalid nested-`<button>` HTML warning under React 19 (the card header is now a `role="button"` element, keeping click and keyboard toggling).
- SQLite driver is now loaded lazily so the server can start and serve JSON-backed data even when the native binding is unavailable.
- Dev server binds all interfaces and accepts Tailscale `*.ts.net` hostnames, so the UI is reachable across the tailnet (over plain HTTP, or HTTPS when fronted by `tailscale serve`).
- PM2 launches the vite UI via the repo-root bin path with an explicit node interpreter, fixing a crash loop (`ERR_MODULE_NOT_FOUND`) that left port 6373 down when npm hoisted vite out of the client workspace.

- **[issue-462] Test protection for hand-entered data** — PostgreSQL integration tests cover scoped tree cleanup, re-indexing, edit reversal, and person edits.

## Added

- **[issue-356] Complete the API reference** — Document all mounted SparseTree and AI Toolkit API routes, including SSE streams and the current behavior of the shadowed AI provider status-list route.

- **[issue-372] Show saved verification decisions and notes** — The Verification Queue lists decisions by outcome, including their notes and dates. Review again clears a decision so the subject can return to the queue.

- Guided verification queue for recording person and parent-link decisions in PostgreSQL, with progress by generation and automatic resume.

- Cause of Death: capture, search, and "unusual death" classification for ancestors. New `/deaths` page lists everyone with a recorded cause; inline editor on the person page edits cause + circumstance (writes through `local_override` so edits survive provider resyncs); manual "Mark unusual" toggle plus auto-classification against a seeded keyword list (drowned, slain, devoured, struck by lightning, etc., editable via `/api/deaths/keywords`). Sparse Tree page gains a `?source=unusual-deaths` toggle that renders a tree seeded from unusual-death ancestors instead of favorites — your "unusual cause of death tree."
- On This Day: dashboard section showing ancestors with birth/death anniversaries on today's date
- Tree auditor agent: BFS-walks family tree validating data integrity (impossible dates, parent age conflicts, placeholder names, unlinked providers)
- Audit persistence in SQLite with pause/resume/cancel support via cursor serialization
- Audit REST API with SSE event streaming, issue accept/reject/undo, bulk operations
- Audit UI: full audit page with issue list/filters, tree view with severity overlays, per-person audit issues panel
- Auto-run schema migrations on server startup
- `hint` severity tier for low-priority audit issues (gray styling, HelpCircle icon)
- File size guard: `npm run check:file-sizes` (wired into CI) fails the build if tracked god-files grow beyond their recorded budget. Locks in shrinkage wins from the Phase 15 god-file remediation

## Changed

- **[issue-406] Reuse one provider link updater** — Wikipedia, Ancestry, LinkedIn, and WikiTree share platform metadata updates. Missing scrape data preserves saved photos and descriptions, and provider identity registration stays consistent.

- Person pages load family members and photo availability in a single request and refresh them after relationship and photo changes.
- Update Yargs to 18.2.1, Vite to 8.4.2, and Lucide React to 1.89.0.
- Update Vite to 8.3.8 and Lucide React to 1.72.0 for current build fixes and icons.

- Refresh visualization, routing, icons, Tailwind/Vite, Chalk, PM2, SQL test helpers, Supertest, and Vitest dependencies with compatible patch/minor releases.

- **[issue-155] PostgreSQL tooling cutover** — Indexing, maintenance, sample generation, startup and schema migrations now use PostgreSQL with JSON read fallback; removed the native SQLite runtime and kept legacy metadata import explicit and read-only.
- **[issue-153] PostgreSQL local data and enrichment** — Local overrides, favorites/tags, discovery dismissals, media, augmentation, death metadata, and refresh writes now preserve user edits and concurrent updates in PostgreSQL, with a read-only SQLite metadata import and JSON rebuild parity coverage.

- **[issue-153] PostgreSQL database favorites** — Database-scoped favorite reads and writes now use PostgreSQL, with an idempotent import from existing SQLite rows and JSON backups while preserving JSON backup writes and legacy fallback behavior.
- **[issue-154] PostgreSQL tree auditor** — Audit runs, review decisions, and undo history now use PostgreSQL, with durable pause/resume checkpoints and transactional safeguards for competing actions.

- **[issue-176] Mobile viewport sizing** — The application shell and sidebar drawer now follow the dynamic viewport, keep their content scrollers within its height, and leave room for device bottom safe areas.
- Local photo discovery now centralizes source suffixes, JPG/PNG precedence, and route construction while preserving per-service priorities.
- On This Day: dashboard section now supports navigating to any date with prev/next day buttons, a date picker, and a one-click "jump to today" button (shows empty state and loading state instead of disappearing)
- Route-level code splitting: all 19 page components lazy-loaded via `React.lazy()` with Suspense fallback in Layout
- Dashboard refresh/calculate-generations now return data synchronously instead of fire-and-forget with Socket.IO
- Split 1457-line `augmentation.service.ts` god file into focused services: `platform-linking.service.ts` (URL parsing, scrapers, link* functions), `augmentation-photo.service.ts` (photo paths, fetch-from-platform), `provider-mapping.service.ts` (provider mapping CRUD)
- Extracted shared `fetchHtml` and `normalizePhotoUrl` utilities; consolidated duplicate `normalizePhotoUrl` from `multi-platform-comparison.service.ts`
- Extracted `ensureAncestryLoggedIn` and `extractAncestryPhotoFromPage` helpers to dedupe Ancestry login + srcset logic
- Renamed `coverage_gap` audit check to `unlinked_provider` for clarity
- Split provider linkage check into primary (FamilySearch, Ancestry) at `info` severity and optional (WikiTree, 23andMe) at `hint` severity
- Removed `unlinked_provider` from default enabled checks (opt-in only)
- Ancestry unlinked_provider check now only flags when child in BFS chain already has ancestry link (chain-aware)
- Audit tree overlay distinguishes "Clean" (audited, no issues) from "Unaudited" persons
- Issue overlay API returns audited person IDs alongside issue data
- Unlinked provider issue detail shows linked providers with checkmarks and missing provider as addition

## Fixed

- **[issue-554] Keep surviving FamilySearch cache files when re-indexing merged people** — `scripts/index.ts` now loads FamilySearch aliases from PostgreSQL so cached re-indexing and refreshes read, fetch, and write the surviving profile instead of reverting to stale pre-merge cache files.

- **[issue-553] Import saved JSON favorites from generation-limited trees into PostgreSQL** — Favorites saved in JSON-only mode under `data/favorites/<ROOT>-<N>/` are now imported into the rebuilt PostgreSQL tree without stripping digit-ending root IDs.

- **[issue-552] Finish legacy SQLite import when unused FamilySearch people remain** — Unreferenced FamilySearch people left over from removed trees or changed parent links no longer block PostgreSQL local-data imports, while un-rebuilt FamilySearch people referenced by local data still abort and roll back the import.

- **[issue-333] Sort search results from the keyboard** — Column headers are buttons that report the sort direction, and screen readers hear the result count.

- **[issue-423] Say when no connection is found** — Find Path shows a message in place of an empty "Path Found" list.

- **[issue-429] Update the map after cancelling** — Places found before Cancel appear without a reload.

- **[issue-446] Rebuild trees whose root ID ends in digits** — The rebuild script no longer reads the last part of an ID such as a FamilySearch ID as a generation limit.

- **[issue-450] Say what Remove Root deletes** — The confirmation lists what is permanently deleted and what happens to people with and without PostgreSQL.

- **[issue-459] Do not offer empty values for upload** — Dates and places that only FamilySearch has are shown but cannot be selected.

- **[issue-341] Keep the original value when using a provider value** — "Use" now records the stored value, so "Revert to original" no longer shows "empty" for fields that had one.

- **[issue-420] Keep ancestry views in sync with navigation** — History and tree links open the person in the address, and late responses cannot replace the current view.

- **[issue-435] Keep provider downloads moving** — Wikipedia and WikiTree fetches follow HTTPS redirects, report failed responses, and time out. Canceling Ancestry Update interrupts its active photo download.

- **[issue-443] Import local edits from large SQLite trees** — The PostgreSQL importer skips unused provider records, keeps edited provider facts, and reports why a legacy snapshot could not be read.
- **[issue-442] Preserve relatives and links from legacy SQLite trees** — The PostgreSQL importer brings over non-FamilySearch IDs, people, tree memberships, relationships, and favorites. To recover data missed by an earlier import, use a separate empty PostgreSQL database.

- **[issue-460] Keep Ancestry upload comparisons current** — Successful uploads update the local comparison. Equivalent date formats match, and replacement photos are optional.

- **[issue-448] Import favorites after each tree rebuild** — Trees added to PostgreSQL later pick up their saved favorites, notes, and tags without a server restart. Removed favorites stay removed.

- **[issue-437] Show failures during Ancestry Update** — Failed hint and download steps show their reasons and count toward the final result. The update stops with instructions to sign in when it cannot restore the Ancestry session.

- **[issue-434] Keep saved profiles when provider downloads fail** — Failed Ancestry and WikiTree downloads show the reason and preserve saved facts and photos.

- **[issue-377] Show accurate Tree Auditor summary counts** — Summary cards use database-wide SQL counts on page load and refresh after audits and issue or change updates.

- **[issue-386] Remove unusable background AI discovery** — Removed the unconsumed background discovery routes and service path; AI Discovery continues through the quick flow, which returns candidates for review and dismissal.

- **[issue-383] Hide unsupported 23andMe coverage** — Coverage checks now use FamilySearch, Ancestry, and WikiTree; the 23andMe provider card only appears when saved credentials can be removed.

- **[issue-343] Keep known parents when linking Ancestry profiles** — Matching parents can gain an Ancestry identity without adding another person or relationship. The comparison table offers Use for missing parents only.

- Preserve typed aliases and occupations when saving fails; report failed add and remove requests.

- **[issue-346] Include provider-added parents in the tree** — Parents added from provider data or by linking an Ancestry profile show up in searches, person lists, and exports. A migration restores eligible parents added before the fix.

- **[issue-374] Keep Tree Auditor gender fixes through re-indexing** — A rebuild preserves a gender correction while provider data still reports an unknown value. A later concrete provider value can replace it.

- **[issue-396] Show saved favorite notes and tags in the sparse tree** — Favorite details come from the tree’s saved favorites.

- **[issue-327] Keyboard navigation in Favorites, Remove Root, and AI Discovery** — The dialogs keep keyboard focus inside, close with Escape, and return focus to their launch buttons. Favorites actions and save errors stay inside the dialog.

- **[issue-407] Parent discovery explains missing Ancestry tree numbers** — SparseTree reports the missing tree number before opening a provider page.

- Report a save error for favorites and person details when configured PostgreSQL is unavailable, preserving their JSON backups. (#447)

- **[issue-352] Browser launch and test stop outcomes** — Preserve failed operation messages in successful HTTP response envelopes so the UI can display the server result and refresh status.
- **[issue-314] AI discovery excludes possibly living people** — Discovery leaves out people flagged as living and people born within the last 110 years who have no death or burial record. The discovery dialog explains that selected ancestor details go to the active AI provider.
- **[issue-331] Mobile menu keyboard navigation** — The closed drawer is skipped when tabbing. Opening it focuses Close menu, and closing it with Escape or Close menu returns focus to Open menu.

- **[issue-329] Higher-contrast text in both themes** — Dates, places, status labels, placeholders, and primary button labels are easier to read.
- **[issue-334] Keyboard focus stays in the ancestry tree** — Vertical ancestor toggles retain focus when showing or hiding a branch. Horizontal ancestor loading keeps focus on the same person, and zooming preserves focus in both views.
- **[issue-344] New roots include their ancestors** — Making a person a root now populates search, person lists, and statistics for the new tree. Calculate generations repairs older trees with missing memberships.

- **[issue-341] Accurate revert tooltips** — Edited names, birth and death dates, and biographies display the stored original value in their revert buttons, even after reloading the person page.

- **[issue-349] Larger GEDCOM files** — Validation, preview and import accept request bodies up to 50 MB. Anything over 100 KB was rejected and shown as a validation error.
- Provider badges and comparison labels now use consistent colors across the app, with higher-contrast text in the light theme.
- The tree auditor now checks mismatched provider names, missing local parents, and likely duplicates that share a close relative. Stale provider records are listed in the Integrity page.

- **[issue-288] Google sign-in stays selected when a provider password is updated** — Saving a new provider password keeps the previously chosen Google sign-in method instead of falling back to password login.
- **[issue-286] Opening a large tree loads personal edits in one step** — person lists, search, and exports apply local edits for the whole page or tree at once instead of one database lookup per person.
- **[issue-285] Missing people and failed actions no longer leave the API hanging** — unknown-person tree requests return 404, and a failed request returns a single error instead of a false success.
- **[issue-283] GEDCOM import and export use the family database** — Exporting an indexed tree works from its canonical id and includes local name edits. An imported file shows up in the database list. Two GEDCOM files that reuse the same person ids stay separate.
- **[issue-282] Requests that run too long now get a timeout response** — Slow API calls now return a 504 instead of hanging, and browser-automation routes are allowed five minutes.

- Keep React DOM aligned with React 19.3.1 so the client starts successfully; group future React patch/minor updates and run the client component tests in CI.

- **[issue-161] Cancel abandoned SSE operations** — Disconnecting an owned ancestry update, hints, bulk discovery, or browser scrape now cancels work and releases its operation slot without writing to the closed stream; intentional background discovery continues.
- **[issue-173] SQLite migrations gate server readiness** — the HTTP listener now starts only after all pending migrations succeed; a migration failure closes SQLite and makes the process exit unsuccessfully instead of serving against an outdated schema.
- **[issue-174] Production API integration coverage** — API integration tests now exercise the mounted production routers and assert search filters, pagination, relationship writes, AI discovery failures and batch limits, and persisted favorites through isolated adapters.
- **[issue-175] Responsive ancestry tree controls** — Tree view headers now wrap cleanly at narrow widths, truncate long titles, and keep generation and zoom buttons at 44×44px touch targets.
- **[issue-172] Relationship search results stay current** — Debounced searches are invalidated when the query, dialog visibility, or database context changes, so stale responses cannot replace visible candidates or clear a newer search's loading state.
- **[issue-171] Accessible application dialogs** — Credential and relationship dialogs now expose labelled modal semantics, keep keyboard focus contained, restore focus when closed, and provide names for their controls.
- **[issue-325] Keyboard-accessible provider uploads** — The Ancestry and FamilySearch upload dialogs keep focus inside, expose each field and photo as a labelled checkbox, and show upload errors where you can act on them.
- **[issue-177] Mobile sidebar touch targets meet 44px minimum** — Primary navigation links, database expanders, the drawer close button, and the theme toggle in the mobile sidebar now render at a 44x44px minimum, matching the hamburger button, instead of the previous 40px.
- **[issue-163] Provider operation failures stay actionable** — Browser connection and provider scraper failures now surface as recoverable errors instead of being reported as a logged-out session or an empty tree list.
- **[issue-162] Provider refresh page cleanup** — Provider comparison refreshes now close their temporary browser page even when Ancestry navigation or scraping fails, preventing failed retries from accumulating pages in the shared browser.
- Nominatim geocoding requests now time out after 15 seconds and are cancelled when their map-stream client disconnects, preventing stalled upstream sockets from blocking the shared geocoding queue.
- AI discovery now rejects unsafe batch settings, limits background runs to one per family database, and lets an active run be cancelled without leaving provider work behind.
- **[issue-158] Unknown API routes now return JSON errors** — Requests to unrecognized `/api` paths receive a stable 404 error envelope instead of the browser app's HTML, while client-side navigation continues to use the SPA fallback.
- The tree auditor now detects genuine birth/death/etc. place disagreements across providers. It reuses the place comparison normalization, so aliases such as `TX`/`Texas`, country synonyms, and a provider's less-detailed place do not create review noise. Date mismatch checks now likewise require a disagreement between sources rather than conflicting values from one source alone.
- Search results now keep their alphabetical ordering. The batch person-loader (`getPersonsBatch`) re-orders rows back to the requested order, fixing a regression where SQLite's `WHERE person_id IN (...)` returned rows in table order and silently discarded the search query's `ORDER BY display_name` (so the default, unsorted search view appeared randomly ordered).
- Platform comparison now treats equivalent place spellings as matches: "Dallas, Texas, USA" vs "Dallas, Texas, United States" (and U.S.A. / United States of America / state abbreviations like TX vs Texas, UK vs United Kingdom, etc.) — no longer flagged as `different`. Place containment is now suffix-based, so "Texas" no longer falsely matches "Texarkana"
- Platform comparison now treats equivalent date formats as matches (e.g., "1979-07-31" vs "31 JUL 1979")
- **[issue-290] Provider comparison highlights added detail** in blue for compatible names, dates, and places, with a Use action and separate conflict counts.
- `isLegacyFormat` augmentation type guard no longer crashes on string/null input
- DELETE database route no longer sends success response on error (headers-already-sent crash)
- **[issue-281] Day-first dates keep the real year** — Lifespans now use the year from dates such as "3 May 1979" instead of the day, and `node scripts/rebuild.ts --all` corrects the stored date years.

- **[issue-318] Purge works again and can erase a person** — `scripts/purge.ts` no longer crashes on nested data folders or deletes your augmentation data by default, and the new `--erase` option removes a person from PostgreSQL, data files and unshared photos.
- **[issue-326] Keyboard access for narrow provider cards** — Profile links and provider actions respond to the keyboard, and expanding or collapsing a card keeps focus on its toggle.

- **[issue-321] Parse full birth dates in quick AI discovery** — JSON-only discovery now uses the shared date parser, so day-first birth dates are filtered by their year when excluding ancient people.

- **[issue-324] Dialog failures stay visible and accessible** — Platform link and relationship search/link/create errors now appear inside their open dialogs as announced alerts; platform URL errors are associated with the input, and credential errors are announced.

- **[issue-328] Person editing** — Edit and photo actions now appear on keyboard focus and stay visible on touchscreens.

- **[issue-337] Expose navigation and disclosure state to assistive technology** — Active sidebar links and page tabs announce the current page, expandable controls expose their state, and the ancestry view menu closes on Escape and returns focus to its button.

- **[issue-338] Tree auditor person cards have clear accessible controls** — Each person card uses one named link for the avatar and details, and the ancestor control announces who it loads.

- **[issue-345] Keep the latest person field edit** — Typed edits and provider values applied with Use share one override. Both upload comparisons use the current value, and you can revert applied places on the person page. The database upgrade keeps the newest existing override for each field.

- **[issue-347] Compare only FamilySearch aliases as already uploaded** — Locally added aliases remain visible as alternate names that can be uploaded.

- **[issue-350] Bad requests and missing trees return client errors** — Malformed or oversized JSON, missing request bodies, unknown trees and invalid root creation now return their appropriate 400, 404, 409 or 413 status with the standard error response. Expected client errors are logged as warnings; unexpected failures keep their 500 stack-trace logging.

- **[issue-332] Page navigation is easier to follow with a keyboard or screen reader** — Browser tabs show the current page or person's name, page links move focus to the main content, and a Skip to content link bypasses the sidebar. Audit and integrity tab changes preserve focus.

- **[issue-354] Keep manually added relatives after re-indexing** — Relatives connected to people in the rebuilt tree remain searchable and included in the tree’s member count.

- **[issue-358] Run Prompt shows results without reloading** — Rebuilt the AI Providers page on the existing HTTP API. Prompts show completed output or a run error, and the browser no longer loads Socket.IO.

- **[issue-340] Fetch missing photos from the desktop provider table** — The fetch action stays visible on missing photos for linked providers.

## Security

- **[issue-320] FamilySearch test fixture anonymized** — Replaced real contributor and genealogy record identifiers, identity details, dates, and places with synthetic values while preserving the response structure used by both specs. The original fixture remains in Git history.

- **[issue-311] Genealogy text cannot run commands** — AI discovery and AI runs now pass prompts and provider arguments to command-line providers as literal text, so record contents are never executed by the shell and discovery works with those providers. Command-line providers are refused on Windows.
- **[issue-312] Other websites can no longer use the local API** — Without an API token, requests with a non-loopback `Host`, a foreign or `null` `Origin`, or a cross-site browser fetch are refused with HTTP 403, blocking DNS rebinding and cross-site requests. The local web UI, `curl` and scripts keep working.
- **[issue-319] GEDCOM exports hide living people** — People who may be living are exported as "Living" with only sex and family links. To export their details, check "Include details of living people" on the export page or add `?includeLiving=true` to the API call.
- **[issue-315] Failed automatic login no longer writes your password to the log** — When the password field could not be typed into during automatic login (for example, a hidden or disabled field), Playwright's error echoed the saved password into the server log as "Auto-login failed". The error is now a generic "Could not fill the password field". If you have seen "Auto-login failed" in your server log, clear that log and consider changing your saved provider password.
- **[issue-313] Screenshots with family records removed** — Removed two root-level dashboard screenshots that showed real family records from the repository, and ignored root-level `*.png` files so screenshots are not committed there again. The images remain in Git history.

- **[issue-284] Data file path containment** — Favorites, database, photo, and provider-cache operations keep IDs within their intended data directories. The API returns HTTP 400 for invalid file identifiers.

- Updated workspace dependencies (`@types/react`, `lucide-react`, `tsx`, `vite`) and added a scoped `pm2` `semver` override (`^7.8.6`) to resolve GHSA-rfgr-cjwv-66j6 (CVE-2026-137201), bringing `npm audit` to zero vulnerabilities.

- **[issue-170] FamilySearch transport hardening** — Replaced the deprecated SDK/request chain with bounded native-fetch reads, isolated bearer tokens, and a fixed production API origin; retained the patched Socket.IO client required by AI Toolkit and added a production dependency audit gate.

- **[issue-169] Network access boundary** — External listeners require a configured bearer token before API or AI Toolkit handlers run; development listeners default to loopback, and browser session tokens are no longer served over HTTP.

- Resolved Dependabot advisories where a clean fix existed: bumped the bundled WebSocket library used by the (transitive) Socket.IO client to a patched version (fixes a memory-disclosure and a denial-of-service advisory), and the bundled cookie library in the FamilySearch SDK to a patched version (fixes a cookie-attribute-injection advisory). Remaining open advisories are confined to the local-only `pm2` dev/ops tool and the deprecated `request` HTTP client inside the FamilySearch SDK — neither is exposed to untrusted input, and both require upstream/SDK replacement to clear.
- SSRF guard on browser navigation: `browserService.navigateTo()` (and the `POST /api/browser/navigate` route) now reject any URL outside an allowlist of genealogy domains (`familysearch.org`, `ancestry.com`, `wikitree.com`, `23andme.com`, `wikipedia.org`, `wikimedia.org`, `linkedin.com`, `findagrave.com`, `geni.com` and their subdomains). Previously the authenticated CDP browser could be driven to arbitrary request-supplied URLs (cloud metadata endpoints, internal services). The guard validates the request-supplied URL; it intentionally does not chase redirect hops, since allowlisted genealogy sites legitimately redirect off-domain during auth (e.g. FamilySearch → Google SSO) — acceptable for a single-user private-network deployment. Allowlist + `isAllowedNavigationUrl()` live in `server/src/utils/validation.ts` with unit coverage in `tests/unit/utils/validation.spec.ts`.

## Removed

- **[issue-401] Remove unused provider readers and routes** — Deleted the obsolete FamilySearch person reader, provider tree and scrape endpoints, photo existence routes, and unused scraper helpers. Ancestry now always uses its working page-side vital reader.

- **[issue-389] Remove unused whole-tree scraper API** — Provider scrapers now expose single-person downloads only; goals and provider docs describe supported imports and uploads.

- Removed the legacy per-person favorites API and unused PostgreSQL-era client and server code. The global favorites list still shows saved legacy records.

- Remove the unused MSW development dependency and its transitive packages.

- Removed the unused Zustand client dependency and its lockfile entries.
- Removed the unused root `concurrently` development dependency and its lockfile dependency tree.
- Socket.IO: removed server (`socket.service.ts`, `socket.io` dep) and client (`socket.ts`, `useSocket.ts` hooks), replaced with synchronous API + existing SSE
- Dead code: `TreeView` component, `ConnectionLine` component, `batchInsert()` (had SQL injection risk), `getCanonicalDbId()` identity function
- Dead `searchService.quickSearch` and `searchService.searchGlobal` methods — uncalled anywhere (the live quick-search route has its own inline SQL) and the last remaining N+1 person-load loops in the search service
- Dead `/socket.io` Vite proxy config
- Removed `lodash.sample` and its declaration file, replacing it with a typed random-element helper for graph path selection.
- Removed the legacy provider sync API, including single-person imports and batch sync that could overwrite local tree data.

- Removed unused person relationship endpoints and their unused client dialog. Adding relatives continues through the checked `link-relationship` route; `unlink-relationship` remains available.
- Removed unused ancestry hint progress, status, and cancel endpoints. Single-person hint processing remains available.
- Removed the legacy genealogy provider registry API and service. Existing `data/genealogy-providers.json` files are no longer read or modified; the provider screen continues to use `/api/scrape-providers`.

- **[issue-451] Restore saved photos after enabling PostgreSQL** — Migrate FamilySearch photo filenames and recover pictures previously moved to blob storage while preserving existing photos.

- **[issue-361] Run the API and CLI directly on Node.js** — Removed the runtime TypeScript loader and added build checks for syntax that Node cannot strip.
- **[issue-366] Keep the client icons locally** — Replaced `lucide-react` with the 89 icons used by the app, preserving Lucide SVG defaults and adding a render regression test.

- **[issue-395] Use corrected person details across the tree** — Search, favorites, paths, maps, statistics, anniversaries, verification, and the auditor now use local edits. Reverting a field restores the provider value.

- **Keep verification notes when a subject reloads** — A typed note is no longer erased when you retry after a loading error, or if typing begins the moment a subject appears.

- **Patch development tooling against new upstream advisories** — Updated the copies of `ws`, `js-yaml`, `fast-json-patch`, and `form-data` used by PM2 and the test tools. PM2 pins the first three to vulnerable versions, so `package.json` overrides them.

- **[issue-514] Revert event edits when a person has several sources** — Reverting a birth, death, or burial field clears the edit wherever it is stored, and new edits replace the existing one instead of leaving an older value on the person page.

- **[issue-515] Faster ancestry trees that stop at loops** — Large trees load without stalling the server on photo checks, a looping family line no longer repeats until the depth limit, and requested depth is now bounded.

- **[issue-516] Faster Tree Stats on large trees** — The stats page runs fewer, parallel database queries, and the gender breakdown now counts everyone without a male or female value as unknown instead of dropping some of them.

- **[issue-517] Faster browsing without PostgreSQL** — Tree files are now read in the background and kept in memory until they change, so the dashboard and tree views no longer re-read them on every request.

- **[issue-518] Faster filtered search** — Location and birth-year filters now read vital events only for the people being searched, instead of everyone in every tree.

- **[issue-519] Faster On This Day on large trees** — The home dashboard now filters birth and death dates by month and day in the database before loading people and photos, so each load reads far fewer rows.

- **[issue-521] Faster, bounded person tree requests** — The person tree endpoint loads relatives one generation at a time, stops at looping parent/child links, and limits depth to 15. An unrecognized `direction` now returns an error.

- **[issue-520] Faster database listing and person reads** — The sidebar and dashboard load the database list in two queries instead of one per database, and person pages and searches run their lookups in parallel. Importing many ancestors also updates each database's timestamp once instead of once per person.

- **[issue-523] Apply PM2 config changes and stop on failed builds** — `./update.sh` recreates SparseTree's PM2 apps so changed scripts and arguments take effect, `npm start` stops before starting PM2 when the build fails, and `npm run pm2:logs` and `npm run dev` show only SparseTree's logs.

- **[issue-524] Faster CI runs** — Test jobs now start in parallel, Playwright downloads only the cached headless browser, documentation-only changes skip CI, and hung jobs stop after 15 minutes.

- **[issue-525] Keep coverage reports out of the built app** — Coverage reports are now written to `coverage/` and served by the API outside production, so `npm run build` no longer bundles them into `client/dist`. If you have an old report, delete the `client/public/code-coverage` folder and rebuild.

- **[issue-526] Keep release and browser test setup in step with NEXT.md** — The release workflow reads `.changelog/NEXT.md` when it is pushed without `/release`, and archives it on `main` without losing later entries. Browser tests no longer fail when `SPARSETREE_API_TOKEN` is set, `playwright-report/` stays out of `git status`, and a stray `test.only` fails the browser CI run.

- **[issue-527] Browser launch works on Linux and follows your port settings** — The browser start script finds Chrome or Chromium on macOS and Linux (or uses `CHROME`) and says why when it cannot. The server honors `CDP_PORT` and `SHARED_CDP_PORTS`, and launching from the web UI no longer opens a second app tab.

- **[issue-530] Label deceased people without a death date as Unknown** — People marked deceased with no recorded death date show Unknown instead of Living in the death field, lifespan, and SparseTree comparison table.

- **[issue-538] Correct setup, API, and storage docs** — The API reference lists only routes that exist and includes the audit counts endpoint. Setup, test, and changelog steps use the repo scripts, and the storage layout shows the current photo, AI, and augmentation folders.

- **[issue-539] Point error messages at the right Settings pages** — Sign-in, browser, and AI provider errors now name Genealogy Providers, AI Providers, and Browser Settings, matching the sidebar labels.

- **[issue-532] Show provider data as cards until the table fits** — Tablets and narrow windows keep the provider cards, so the Mother, Status, and Actions columns are no longer cut off. Cards gain the Ancestry Hints action, the table shows difference counts for FamilySearch and WikiTree, and action buttons are larger and named for screen readers.

- **[issue-528] Stopping a test run stops all of it** — Stop and server shutdown now end the whole test process tree instead of leaving Vitest workers running, and the unit test type runs only the unit suite.

- **[issue-529] Accessible desktop photo actions** — Missing provider photos now show a button named for the provider, such as "Fetch photo from Ancestry", in the desktop table, and the "Use as primary" control names its provider, is marked busy while loading, and is a proper button.

- **[issue-531] Keep your text when an inline save fails** — If saving a name, date, biography or other inline field fails, the editor now stays open with what you typed so you can retry. The Edit, Save, Cancel and Revert buttons are also larger and easier to tap.

- **[issue-533] Fix layout, place editing and error recovery on the person page** — Birth and death places can now be added, edited and reverted inline and are no longer cut off, the lifespan updates right after a save, cause of death sits below the vital events, the family "+ Add" buttons stay on one line on phones, and a failed load offers Retry and a link to the Dashboard.

- **[issue-534] Person detail panels read better in light mode and on narrow screens** — Audit issue, gender, and upload dialog colors and layout were tightened for light mode, the audit panel no longer flashes a loading card, close buttons are easier to hit, and the Ancestry comparison can be retried after an error.

- **[issue-535] Unknown pages explain themselves and GEDCOM and Statistics are in the sidebar** — Unknown addresses now show a "Page not found" page with a link back to the Dashboard instead of a blank screen. GEDCOM Tools is in the Settings section, and Statistics is in each database's menu. The Remove button in the Dashboard confirmation is readable in light mode.

- **[issue-544] Keep names, notes and occupations intact in GEDCOM files** — Imported names no longer show slashes, the first name, birth, death and burial in a record win, and later names are kept as aliases. Multi-line notes, shared note records and every occupation are imported, and exports can be read back without losing names, aliases, occupations or biography. To correct a tree that was already imported, import the file again with "replace".

- **[issue-546] Keep source citations in GEDCOM files** — Sources cited on a person or on their birth, death or burial are now imported, shown in a Sources section on the person page, and written back when you export. Sources of people exported as "Living" are left out. To add sources to a tree that was already imported, import the file again with "replace".

- **[issue-555] Show migrated Wikipedia photos on Favorites pages** — Favorites lists now fall back to canonical `<ULID>-wiki.<ext>` photos on disk when a person's Wikipedia augmentation still records the pre-migration filename.

- **[issue-550] Close newly opened browser tabs on navigation or scraping errors** — Failed page navigations in `browserService.createPage` and errors during Ancestry upload or platform-linking scrapes now close their opened tab in a `finally` block instead of leaving orphaned tabs behind.
