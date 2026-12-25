// Re-export fact types
export * from './fact-types.js';

// Vital event (birth, death, burial)
export interface VitalEvent {
  date?: string;               // Original format (supports BC notation)
  dateFormal?: string;         // ISO-like formal date (+1151, -1620 for BC)
  place?: string;
  placeId?: string;            // For future geo features
}

// ============================================================================
// Expanded Data Model (Phase 15.6+)
// ============================================================================

// Life event - comprehensive event storage for all GEDCOM-X and provider fact types
export interface LifeEvent {
  eventId: string;             // ULID
  personId: string;
  eventType: string;           // GEDCOM-X URI or custom type
  eventRole?: string;          // principal, witness, officiant, etc.

  // Temporal data
  dateOriginal?: string;       // Original text (e.g., "abt 1523", "12 Mar 1847")
  dateFormal?: string;         // GEDCOM-X formal date
  dateYear?: number;           // Extracted year for range queries
  dateMonth?: number;
  dateDay?: number;
  dateEndYear?: number;        // For date ranges

  // Location data
  placeOriginal?: string;      // Original place text
  placeNormalized?: string;    // Standardized place name
  placeId?: string;            // FamilySearch/GeoNames place ID

  // Event details
  value?: string;              // Primary value (e.g., occupation name, title)
  description?: string;        // Extended description/notes
  cause?: string;              // For death events

  // Provenance
  source: string;              // Provider: 'familysearch', 'ancestry', 'local'
  sourceId?: string;           // Provider's fact ID
  confidence?: number;

  createdAt?: string;
  updatedAt?: string;
}

// Note - for LifeSketch, stories, research notes
export interface Note {
  noteId: string;              // ULID
  personId: string;
  noteType: string;            // 'life_sketch', 'research', 'story', 'memorial', 'custom'
  title?: string;
  content: string;
  contentType?: string;        // 'text', 'markdown', 'html'
  language?: string;

  // Provenance
  source: string;              // 'familysearch', 'local', 'ai_generated'
  sourceId?: string;           // Provider's note/memory ID
  author?: string;

  createdAt?: string;
  updatedAt?: string;
}

// Local override - user edits that survive re-sync from providers
export interface LocalOverride {
  overrideId: string;          // ULID

  // What is being overridden
  entityType: string;          // 'person', 'life_event', 'relationship', 'note'
  entityId: string;            // ID of the entity being overridden
  fieldName: string;           // Which field is overridden

  // Override values
  originalValue?: string;      // What the provider had (for diff/revert)
  overrideValue?: string;      // User's value

  // Metadata
  reason?: string;             // Why the user made this change
  source?: string;             // 'local', 'research', 'family_knowledge'

  createdAt?: string;
  updatedAt?: string;
}

// Person data stored in graph database
export interface Person {
  // Identity
  name: string;                  // Preferred/display name
  birthName?: string;            // Birth/maiden name (if different from display name)
  marriedNames?: string[];       // Names taken after marriage
  aliases?: string[];            // Also known as names (nicknames, alternate spellings)
  alternateNames?: string[];     // Deprecated: all non-preferred names (kept for backwards compat)
  gender?: 'male' | 'female' | 'unknown';
  living: boolean;

  // Canonical identity (ULID-based, set when using the normalized query store)
  canonicalId?: string;          // ULID - canonical identifier across all providers

  // Vital Events
  birth?: VitalEvent;
  death?: VitalEvent;
  burial?: VitalEvent;

  // Life Details
  occupations?: string[];      // Multiple occupations/titles
  religion?: string;
  bio?: string;                // FamilySearch life sketch

  // Relationships (FamilySearch IDs or canonical ULIDs)
  parents: (string | null)[];  // [fatherId, motherId] convention
  children: string[];
  spouses?: string[];

  // Metadata
  lastModified?: string;       // When FS record was last updated

  // Compatibility fields (computed from above)
  lifespan: string;            // Computed from birth.date and death.date
  location?: string;           // First available place (birth or death)
  occupation?: string;         // First occupation (for backwards compat)
}

// All platforms a person can be linked to (superset of BuiltInProvider)
// Includes manual-link platforms (wikipedia, linkedin, findagrave, etc.) that use
// augmentation-style scraping rather than built-in provider scrapers
export type PlatformType = 'familysearch' | 'wikipedia' | 'findagrave' | 'heritage' | 'ancestry' | 'geni' | 'wikitree' | 'myheritage' | 'findmypast' | '23andme' | 'linkedin';

// Providers with built-in browser scrapers for tree traversal and parent discovery
// Manual-link platforms (linkedin, wikipedia, etc.) are NOT included here
export type BuiltInProvider = 'familysearch' | 'ancestry' | '23andme' | 'wikitree';

// Runtime constant of all built-in providers (keeps type and value in sync)
export const BUILT_IN_PROVIDERS: readonly BuiltInProvider[] = ['familysearch', 'ancestry', 'wikitree', '23andme'] as const;

// Legacy: Genealogy provider authentication types (kept for backward compatibility)
export type GenealogyAuthType = 'oauth2' | 'api_key' | 'session_token' | 'none';

// Legacy: Configuration for a genealogy data provider (kept for backward compatibility)
export interface GenealogyProviderConfig {
  id: string;
  name: string;
  platform: PlatformType;
  enabled: boolean;
  authType: GenealogyAuthType;
  credentials?: {
    accessToken?: string;
    apiKey?: string;
    clientId?: string;
    clientSecret?: string;
  };
  rateLimit: {
    requestsPerWindow: number;
    windowSeconds: number;
    minDelayMs: number;
    maxDelayMs: number;
  };
  baseUrl: string;
  timeout: number;
  lastConnected?: string;
  connectionStatus?: 'connected' | 'disconnected' | 'error';
}

// Legacy: Registry of all configured genealogy providers (kept for backward compatibility)
export interface GenealogyProviderRegistry {
  activeProvider: string | null;
  providers: Record<string, GenealogyProviderConfig>;
}

// Provider session status (checked via browser)
export interface ProviderSessionStatus {
  provider: BuiltInProvider;
  enabled: boolean;
  loggedIn: boolean;
  lastChecked?: string;
  userName?: string;
}

// Tree information from a provider
export interface ProviderTreeInfo {
  provider: BuiltInProvider;
  treeId: string;
  treeName: string;
  personCount?: number;
  rootPersonId?: string;
}

export type ProviderOperation = 'check-session' | 'discover-trees';

export interface ProviderOperationFailure {
  code: 'PROVIDER_OPERATION_FAILED';
  provider: BuiltInProvider;
  operation: ProviderOperation;
  message: string;
}

export type ProviderOperationResult<T> =
  | { success: true; data: T }
  | { success: false; error: ProviderOperationFailure };

export interface ProviderSessionCheckSummary {
  statuses: Partial<Record<BuiltInProvider, ProviderSessionStatus>>;
  failures: Partial<Record<BuiltInProvider, ProviderOperationFailure>>;
}

// Auto-login method type
export type AutoLoginMethod = 'credentials' | 'google';

// Result of ensureAuthenticated() pre-flight check
export interface EnsureAuthResult {
  authenticated: boolean;
  method?: AutoLoginMethod;
  alreadyLoggedIn?: boolean;
  error?: string;
}

// User configuration for a provider
export interface UserProviderConfig {
  provider: BuiltInProvider;
  enabled: boolean;
  defaultTreeId?: string;
  rateLimit: {
    minDelayMs: number;
    maxDelayMs: number;
  };
  // Browser scrape options
  browserScrapeEnabled: boolean;  // Whether browser scraping is enabled for this provider
  browserLoggedIn: boolean;       // User has confirmed they've logged into browser for this provider
  browserLastLogin?: string;      // Last time user confirmed browser login (ISO date)
  // Credential options
  hasCredentials?: boolean;       // Whether credentials are stored for this provider
  autoLoginEnabled?: boolean;     // Whether to auto-login when session expires
  autoLoginMethod?: AutoLoginMethod; // 'credentials' or 'google' (FamilySearch only)
}

// Login credentials for a provider (stored securely, never exposed in full via API)
export interface ProviderCredentials {
  email?: string;
  username?: string;
  password?: string;
  lastUpdated?: string;
}

// Status of credentials (returned by API - no password)
export interface CredentialsStatus {
  hasCredentials: boolean;
  email?: string;
  username?: string;
  autoLoginEnabled: boolean;
  autoLoginMethod?: AutoLoginMethod; // 'credentials' or 'google'
  lastUpdated?: string;
}

// Registry of all provider configurations
export interface ProviderRegistry {
  providers: Record<BuiltInProvider, UserProviderConfig>;
  lastUpdated: string;
}

// Scraped person data from any provider
export interface ScrapedPersonData {
  externalId: string;
  provider: BuiltInProvider;
  name: string;
  gender?: 'male' | 'female' | 'unknown';
  birth?: { date?: string; place?: string };
  death?: { date?: string; place?: string };
  fatherExternalId?: string;
  motherExternalId?: string;
  fatherUrl?: string;              // Provider URL for father (cached, not auto-applied)
  motherUrl?: string;              // Provider URL for mother (cached, not auto-applied)
  spouseExternalIds?: string[];
  alternateNames?: string[];
  fatherName?: string;
  motherName?: string;
  childrenCount?: number;
  occupations?: string[];
  photoUrl?: string;
  sourceUrl: string;
  scrapedAt: string;
}

// GEDCOM Types
export interface GedcomPerson {
  id: string;
  name: string;
  givenName?: string;
  surname?: string;
  gender?: 'M' | 'F' | 'U';
  birth?: { date?: string; place?: string };
  death?: { date?: string; place?: string };
  burial?: { date?: string; place?: string };
  familyChildIds?: string[];  // FAM IDs where this person is a child
  familySpouseIds?: string[]; // FAM IDs where this person is a spouse
  notes?: string;
}

export interface GedcomFamily {
  id: string;
  husbandId?: string;
  wifeId?: string;
  childIds?: string[];
  marriageDate?: string;
  marriagePlace?: string;
}

export interface GedcomFile {
  header: {
    source?: string;
    version?: string;
    charset?: string;
    submitter?: string;
  };
  individuals: Record<string, GedcomPerson>;
  families: Record<string, GedcomFamily>;
}

// Sync types
export interface ProviderComparison {
  personId: string;
  localPerson: Person;
  providerData: Record<BuiltInProvider, ScrapedPersonData | null>;
  differences: Array<{
    field: string;
    localValue?: string;
    providerValues: Record<BuiltInProvider, string | undefined>;
  }>;
}

export interface SyncProgress {
  phase: 'initializing' | 'comparing' | 'importing' | 'exporting' | 'complete' | 'error';
  currentIndex: number;
  totalCount: number;
  currentPerson?: string;
  imported: number;
  exported: number;
  skipped: number;
  errors: string[];
}

// ============================================================================
// Multi-Platform Comparison Types
// ============================================================================

// View mode for PersonDetail page
export type PersonDetailViewMode = 'provider-data' | 'golden-copy';

// Status of a field comparison across providers
export type ComparisonStatus = 'match' | 'different' | 'missing_local' | 'missing_provider';

// Comparison result for a single field across providers
export interface FieldComparison {
  fieldName: string;           // Internal field name: 'birthDate', 'birthPlace', etc.
  label: string;               // Human-readable label: 'Birth Date', 'Birth Place', etc.
  localValue: string | null;   // FamilySearch value (baseline/primary source)
  localUrl?: string;           // Optional link URL for the local value
  providerValues: Record<string, {
    value: string | null;
    status: ComparisonStatus;
    lastScrapedAt?: string;
    url?: string;              // Optional link URL for the provider value
  }>;
}

// Provider link status for a person
export interface ProviderLinkInfo {
  provider: BuiltInProvider;
  isLinked: boolean;
  externalId?: string;
  url?: string;
  lastScrapedAt?: string;
  scrapeError?: string;
}

// Full multi-platform comparison result
export interface MultiPlatformComparison {
  personId: string;            // Can be canonical ULID or external ID
  canonicalId: string;         // Canonical ULID
  displayName: string;         // Person's display name
  providers: ProviderLinkInfo[];
  fields: FieldComparison[];
  summary: {
    totalFields: number;
    matchingFields: number;
    differingFields: number;
    missingOnProviders: Record<string, number>;
  };
  generatedAt: string;
}

// Cached provider data (stored in data/provider-cache/{provider}/{externalId}.json)
export interface ProviderCache {
  personId: string;            // Canonical ID or FamilySearch ID
  provider: BuiltInProvider;
  externalId: string;          // Provider's external ID
  scrapedData: ScrapedPersonData;
  scrapedAt: string;
  sourceUrl?: string;
}

// Mapping a person to an external provider record
export interface ProviderPersonMapping {
  platform: PlatformType;
  url: string;
  externalId?: string;
  linkedAt: string;
  verified?: boolean;
  providerId: string;
  confidence?: 'high' | 'medium' | 'low';
  matchedBy?: 'manual' | 'auto' | 'imported';
  lastSynced?: string;
}

export interface PlatformReference {
  platform: PlatformType;
  url: string;
  externalId?: string;         // Platform-specific ID
  linkedAt: string;            // When we linked it
  verified?: boolean;          // Manual verification flag
  photoUrl?: string;           // Photo URL discovered from this platform (not yet downloaded)
}

// Photo from any source
export interface PersonPhoto {
  url: string;
  source: string;              // Which platform
  localPath?: string;          // Downloaded copy
  isPrimary?: boolean;
  downloadedAt?: string;
}

// Description from any source
export interface PersonDescription {
  text: string;
  source: string;
  language?: string;
}

// Favorite data for a person
export interface FavoriteData {
  isFavorite: boolean;
  whyInteresting: string;
  addedAt: string;
  tags: string[];  // Categorization (e.g., "royalty", "notable", "immigrant", "revolutionary")
}

// Augmentation record for cross-platform data
export interface PersonAugmentation {
  id: string;                  // FamilySearch ID

  // Platform links
  platforms: PlatformReference[];

  // Consolidated data from all sources
  photos: PersonPhoto[];

  descriptions: PersonDescription[];

  // Custom overrides (user-provided)
  customBio?: string;
  customPhotoUrl?: string;
  notes?: string;              // Research notes

  // Provider-specific mappings (links to configured providers)
  providerMappings?: ProviderPersonMapping[];

  // Favorite marking
  favorite?: FavoriteData;

  updatedAt: string;
}

// External identity mapping (for multi-provider support)
export interface ExternalIdentity {
  source: string;              // 'familysearch', 'ancestry', 'wikitree', etc.
  externalId: string;          // Provider's ID for this person
  url?: string;                // Profile URL on provider
  confidence?: number;         // 0.0-1.0 confidence this is the same person
  lastSeenAt?: string;
}

// Claim/fact with provenance
export interface Claim {
  claimId: string;             // ULID
  predicate: string;           // 'occupation', 'religion', 'alias', etc.
  valueText?: string;
  valueDate?: string;
  source?: string;
  confidence?: number;
}

// Graph database format (db-{id}.json)
export interface Database {
  [personId: string]: Person;
}

// Database metadata for listing
export interface DatabaseInfo {
  id: string;                  // Root person's canonical ULID (for URL routing)
  legacyId?: string;           // Original db_id for file references (e.g., "9CNK-KN3")
  filename: string;
  personCount: number;
  rootId: string;              // Same as id - root person's canonical ULID
  rootExternalId?: string;     // @deprecated Still populated from externalIds.familysearch for backward compat. New code should read from externalIds instead.
  externalIds?: Record<string, string>; // All external IDs by platform (e.g., { familysearch: 'GW21-BZR', ancestry: '12345' })
  rootName?: string;           // Name of the root person
  maxGenerations?: number;
  sourceProvider?: string;     // Provider ID that was used to create this database
  sourceRootExternalId?: string; // External ID from the source provider
  isSample?: boolean;          // True if this is a bundled sample database
  hasPhoto?: boolean;          // True if root person has a photo
}

// Tree statistics for data completeness dashboard
export interface TreeStats {
  totalPersons: number;
  gender: { male: number; female: number; unknown: number };
  completeness: {
    hasBirthDate: number;
    hasBirthPlace: number;
    hasDeathDate: number;
    hasDeathPlace: number;
    hasPhoto: number;
  };
  providers: Record<string, number>;
  favorites: number;
  generations: { generation: number; count: number }[];
  centuries: { century: number; count: number }[];
  surnames: { surname: string; count: number }[];
  lifespans: {
    overall: { avgAge: number; count: number } | null;
    byGender: { gender: string; avgAge: number; count: number }[];
    byCentury: { century: number; avgAge: number; count: number }[];
  };
  birthPlaces: { place: string; count: number }[];
  birthCountries: { country: string; count: number }[];
  occupations: { occupation: string; count: number }[];
}

// On This Day - ancestors with anniversaries on a given date
export interface OnThisDayEvent {
  personId: string;
  displayName: string;
  gender?: 'male' | 'female' | 'unknown';
  eventType: 'birth' | 'death';
  dateOriginal: string;
  year: number | null;
  place?: string;
  hasPhoto: boolean;
}

// Person with ID included
export interface PersonWithId extends Person {
  id: string;                  // Canonical ULID for URL routing
  externalId?: string;         // Primary external ID (FamilySearch) for display/linking
}

// Tree node for D3 visualization
export interface TreeNode {
  id: string;
  name: string;
  lifespan: string;
  location?: string;
  occupation?: string;
  children?: TreeNode[];
  _collapsed?: boolean;
}

// Path finding result
export interface PathResult {
  path: PersonWithId[];
  length: number;
  method: 'shortest' | 'longest' | 'random';
}

// Search query parameters
export interface SearchParams {
  q?: string;
  location?: string;
  occupation?: string;
  birthAfter?: string;
  birthBefore?: string;
  generationMin?: number;
  generationMax?: number;
  hasPhoto?: boolean;
  hasBio?: boolean;
  page?: number;
  limit?: number;
}

// Search result with pagination
export interface SearchResult {
  results: PersonWithId[];
  total: number;
  page: number;
  limit: number;
  totalPages: number;
}

// Indexer job options
export interface IndexOptions {
  rootId: string;
  maxGenerations?: number;
  ignoreIds?: string[];
  cacheMode?: 'all' | 'complete' | 'none';
  oldest?: string;
}

// Indexer job status
export interface IndexerStatus {
  jobId: string | null;
  status: 'idle' | 'running' | 'stopping' | 'completed' | 'error';
  rootId?: string;
  progress?: IndexerProgress;
  startedAt?: string;
  error?: string;
}

// Indexer progress data
export interface IndexerProgress {
  new: number;
  cached: number;
  refreshed: number;
  generations: number;
  deepest: string;
  currentPerson?: string;
}

// SSE event types
export type IndexerEventType = 'started' | 'progress' | 'person' | 'completed' | 'error' | 'stopped';

export interface IndexerEvent {
  type: IndexerEventType;
  timestamp: string;
  data: {
    jobId?: string;
    rootId?: string;
    options?: IndexOptions;
    progress?: IndexerProgress;
    personId?: string;
    personName?: string;
    generation?: number;
    personStatus?: 'new' | 'cached' | 'refreshed';
    totalPersons?: number;
    databaseFile?: string;
    message?: string;
  };
}

// API response wrapper
export interface ApiResponse<T> {
  success: boolean;
  data?: T;
  error?: string;
}

// Sparse tree node for favorites visualization
export interface SparseTreeNode {
  id: string;
  name: string;
  lifespan: string;
  photoUrl?: string;
  whyInteresting?: string;
  tags?: string[];
  generationFromRoot: number;
  generationsSkipped?: number;  // From previous visible node
  isFavorite: boolean;
  children?: SparseTreeNode[];
  nodeType: 'person' | 'junction';  // Discriminate between person and junction nodes
  junctionLineage?: 'paternal' | 'maternal' | 'unknown';  // Lineage for junction nodes
  // Lineage badges - which lineages connect from this node to ancestors
  hasPaternal?: boolean;  // Has paternal ancestor connections
  hasMaternal?: boolean;  // Has maternal ancestor connections
  lineageFromParent?: 'paternal' | 'maternal' | 'unknown';  // How this node connects to its parent
}

// Sparse tree result
export interface SparseTreeResult {
  root: SparseTreeNode;
  totalFavorites: number;
  maxGeneration: number;
}

// Which seed set drives the sparse tree
export type SparseTreeSource = 'favorites' | 'unusual-deaths';

// Favorite with person info (for listing)
export interface FavoriteWithPerson {
  personId: string;      // Canonical ULID for URL routing
  externalId?: string;   // FamilySearch ID for display/linking
  name: string;
  lifespan: string;
  photoUrl?: string;
  favorite: FavoriteData;
  databases: string[];  // Which databases contain this person
}

// Favorites list response
export interface FavoritesList {
  favorites: FavoriteWithPerson[];
  total: number;
  page: number;
  limit: number;
  totalPages: number;
  allTags: string[];  // All unique tags across favorites
}

// Ancestry Tree Types (FamilySearch-style visualization)

// Person card data for ancestry tree
export interface AncestryPersonCard {
  id: string;
  name: string;
  lifespan: string;
  gender: 'male' | 'female' | 'unknown';
  photoUrl?: string;
  hasMoreAncestors: boolean;
  // Extended fields for detailed views
  birthPlace?: string;
  deathPlace?: string;
  occupation?: string;
}

// Family unit containing father and mother cards
export interface AncestryFamilyUnit {
  id: string;
  father?: AncestryPersonCard;
  mother?: AncestryPersonCard;
  generation: number;
  // Separate parent units for each parent's ancestry line
  fatherParentUnits?: AncestryFamilyUnit[];
  motherParentUnits?: AncestryFamilyUnit[];
}

// Full ancestry tree result
export interface AncestryTreeResult {
  rootPerson: AncestryPersonCard;
  rootSpouse?: AncestryPersonCard;
  parentUnits?: AncestryFamilyUnit[];
  maxGenerationLoaded: number;
}

// Request to expand a specific generation
export interface ExpandAncestryRequest {
  fatherId?: string;
  motherId?: string;
}

// ============================================================================
// Data Integrity Types
// ============================================================================

// Summary of all integrity checks for a database
export interface IntegritySummary {
  dbId: string;
  coverageGaps: number;       // Persons not linked to all configured providers
  parentLinkageGaps: number;  // Parent edges where parent lacks provider link
  orphanedEdges: number;      // Parent edges referencing non-existent persons
  staleRecords: number;       // Provider cache files older than threshold
  checkedAt: string;
}

// Person missing some provider links
export interface ProviderCoverageGap {
  personId: string;
  displayName: string;
  linkedProviders: string[];   // Providers this person IS linked to
  missingProviders: string[];  // Providers this person is NOT linked to
  generation?: number;         // Distance from root (0 = root, 1 = parents, etc.)
}

// Parent exists locally but lacks a provider link
export interface ParentLinkageGap {
  childId: string;
  childName: string;
  parentId: string;
  parentName: string;
  parentRole: string;          // 'father' | 'mother' | 'parent'
  provider: string;            // The provider the parent is missing a link for
  childHasProviderLink: boolean;
}

// Parent edge referencing a non-existent person record
export interface OrphanedEdge {
  edgeId: number;
  childId: string;
  parentId: string;
  parentRole: string;
  missingPerson: 'child' | 'parent' | 'both';
}

// Provider cache older than threshold
export interface StaleRecord {
  personId: string;
  displayName: string;
  provider: string;
  externalId: string;
  scrapedAt: string;
  ageDays: number;
}

// SSE progress events for bulk discovery
export interface BulkDiscoveryProgress {
  type: 'started' | 'progress' | 'completed' | 'error' | 'cancelled';
  operationId: string;
  provider: string;
  current: number;
  total: number;
  discovered: number;
  skipped: number;
  errors: number;
  currentPerson?: string;
  message?: string;
}

// ============================================================================
// Ancestry Hints Automation Types
// ============================================================================

// SSE progress events for Ancestry hints processing
export interface AncestryHintProgress {
  type: 'started' | 'progress' | 'hint_found' | 'hint_processed' | 'completed' | 'error' | 'cancelled';
  operationId: string;
  personId?: string;
  personName?: string;
  treeId: string;
  current: number;
  total: number;
  hintsProcessed: number;
  hintsSkipped: number;
  errors: number;
  currentHint?: string;
  message: string;
}

// Result of processing hints for a single person
export interface AncestryHintResult {
  personId: string;
  treeId: string;
  hintsFound: number;
  hintsProcessed: number;
  hintsSkipped: number;
  errors: string[];
}

// ============================================================================
// Ancestry Update Automation Types
// ============================================================================

// SSE progress events for Ancestry update processing
export interface AncestryUpdateProgress {
  type: 'started' | 'queue_built' | 'person_started' | 'step_complete' |
        'person_complete' | 'completed' | 'error' | 'cancelled';
  operationId: string;
  dbId: string;
  queueSize: number;
  processedCount: number;
  currentGeneration: number;
  maxGenerations: number | 'full';
  currentPerson?: { personId: string; personName: string; generation: number };
  currentStep?: 'ensureRecord' | 'processHints' | 'downloadData' | 'queueParents';
  stepMessage?: string;
  stats: {
    recordsLinked: number;
    hintsProcessed: number;
    dataDownloaded: number;
    parentsQueued: number;
    skipped: number;
    errors: number;
  };
  logEntry?: { timestamp: string; level: string; message: string; emoji: string };
  message: string;
}

// ============================================================================
// Migration Map Types
// ============================================================================

export interface MapCoords {
  lat: number;
  lng: number;
}

export interface MapPerson {
  id: string;
  name: string;
  lifespan: string;
  gender: 'male' | 'female' | 'unknown';
  generation: number;
  lineage: 'paternal' | 'maternal' | 'self';
  birthPlace?: string;
  birthCoords?: MapCoords;
  birthYear?: number;
  deathPlace?: string;
  deathCoords?: MapCoords;
  deathYear?: number;
  photoUrl?: string;
  isFavorite?: boolean;
  parentId?: string;
}

export interface MapData {
  persons: MapPerson[];
  ungeocoded: string[];
  geocodeStats: {
    resolved: number;
    pending: number;
    notFound: number;
    error: number;
    total: number;
  };
}

export interface GeocodeProgress {
  type: 'progress' | 'complete' | 'error';
  current: number;
  total: number;
  place?: string;
  status?: 'resolved' | 'not_found' | 'error' | 'cached';
  message?: string;
}

// Status of the Ancestry update operation
export interface AncestryUpdateStatus {
  running: boolean;
  operationId: string | null;
  dbId?: string;
  progress?: AncestryUpdateProgress;
}

// ============================================================================
// Tree Auditor Agent Types
// ============================================================================

export type AuditIssueType =
  | 'impossible_date'
  | 'parent_age_conflict'
  | 'placeholder_name'
  | 'missing_gender'
  | 'unlinked_provider'
  | 'date_mismatch'
  | 'place_mismatch'
  | 'name_mismatch'
  | 'missing_parents'
  | 'stale_record'
  | 'orphaned_edge'
  | 'duplicate_suspect';

export type AuditIssueSeverity = 'error' | 'warning' | 'info' | 'hint';
export type AuditIssueStatus = 'open' | 'accepted' | 'rejected' | 'auto_applied';
export type AuditRunStatus = 'queued' | 'running' | 'paused' | 'completed' | 'cancelled' | 'error';

export interface AuditRunConfig {
  depthLimit: number | null;
  checksEnabled: AuditIssueType[];
  autoAccept: boolean;
  autoAcceptTypes: AuditIssueType[];
  batchSize: number;
  staleDays: number;
}

export interface AuditRun {
  runId: string;
  dbId: string;
  rootPersonId: string;
  status: AuditRunStatus;
  config: AuditRunConfig;
  cursor: AuditCursor | null;
  startedAt: string | null;
  pausedAt: string | null;
  completedAt: string | null;
  personsChecked: number;
  issuesFound: number;
  fixesApplied: number;
  errorMessage: string | null;
}

export interface AuditCursor {
  currentGeneration: number;
  pendingPersonIds: string[];
  checkedPersonIds: string[];
}

export interface AuditIssue {
  issueId: string;
  runId: string;
  personId: string;
  personName?: string;
  issueType: AuditIssueType;
  severity: AuditIssueSeverity;
  description: string;
  currentValue: string | null;
  suggestedValue: string | null;
  suggestedSource: string | null;
  status: AuditIssueStatus;
  resolvedAt: string | null;
  createdAt: string;
}

export interface AuditChange {
  changeId: string;
  issueId: string | null;
  personId: string;
  tableName: string;
  field: string;
  oldValue: string | null;
  newValue: string | null;
  appliedAt: string;
}

export interface AuditProgress {
  type: 'started' | 'progress' | 'generation_complete' | 'completed' | 'paused' | 'error' | 'cancelled';
  runId: string;
  current: number;
  total: number;
  generation: number;
  personsChecked: number;
  issuesFound: number;
  fixesApplied: number;
  currentPerson?: string;
  message: string;
}

export interface AuditSummary {
  run: AuditRun;
  issuesByType: Record<string, number>;
  issuesBySeverity: Record<string, number>;
  issuesByStatus: Record<string, number>;
}

export type VerificationSubject =
  | { subjectType: 'person'; personId: string; parentId?: never }
  | { subjectType: 'parent_edge'; personId: string; parentId: string };

export type VerificationDecision = 'confirmed' | 'rejected' | 'needs_research';
export type VerificationDecisionInput = VerificationSubject & { decision: VerificationDecision; note?: string };

export interface VerificationGeneration {
  generation: number;
  decided: number;
  total: number;
}

export interface VerificationItem {
  subject: VerificationSubject;
  generation: number;
  cursor: string;
  person: PersonWithId;
  parent?: PersonWithId;
  relatives: Array<{ id: string; name: string; relationship: 'parent' | 'child' | 'spouse' }>;
  issues: Array<Pick<AuditIssue, 'issueId' | 'personId' | 'severity' | 'description'>>;
}

export interface VerificationOverview {
  item: VerificationItem | null;
  progress: VerificationGeneration[];
}
