import type { RelationshipType } from '../types/relationship';
import type {
  DatabaseInfo,
  TreeStats,
  PersonWithId,
  SearchResult,
  SearchParams,
  PathResult,
  TreeNode,
  IndexerStatus,
  IndexOptions,
  PersonAugmentation,
  GenealogyProviderConfig,
  GenealogyProviderRegistry,
  ProviderPersonMapping,
  PlatformType,
  GenealogyAuthType,
  FavoriteData,
  FavoritesList,
  FavoriteWithPerson,
  SparseTreeResult,
  AncestryTreeResult,
  AncestryFamilyUnit,
  ExpandAncestryRequest,
  BuiltInProvider,
  ProviderSessionStatus,
  ProviderTreeInfo,
  UserProviderConfig,
  ProviderComparison,
  ScrapedPersonData,
  CredentialsStatus,
  MultiPlatformComparison,
  ProviderCache,
  IntegritySummary,
  ProviderCoverageGap,
  ParentLinkageGap,
  OrphanedEdge,
  StaleRecord,
  AncestryHintResult,
  AncestryUpdateStatus,
  MapData,
  AuditRun,
  AuditRunConfig,
  AuditIssue,
  AuditChange,
  AuditSummary,
  OnThisDayEvent,
  SparseTreeSource,
} from '@fsf/shared';

export const BASE_URL = '/api';

export async function fetchJson<T>(url: string, options?: RequestInit & { signal?: AbortSignal }): Promise<T> {
  const response = await fetch(`${BASE_URL}${url}`, {
    headers: { 'Content-Type': 'application/json' },
    ...options
  });

  const data = await response.json();

  if (!response.ok || !data.success) {
    throw Object.assign(new Error(data.error || 'Request failed'), { status: response.status });
  }

  return data.data;
}

export const api = {
  // Databases (Roots)
  listDatabases: () => fetchJson<DatabaseInfo[]>('/databases'),

  getDatabase: (id: string) => fetchJson<DatabaseInfo>(`/databases/${id}`),

  createRoot: (personId: string, maxGenerations?: number) =>
    fetchJson<DatabaseInfo>('/databases', {
      method: 'POST',
      body: JSON.stringify({ personId, maxGenerations })
    }),

  updateRoot: (id: string, maxGenerations?: number | null) =>
    fetchJson<DatabaseInfo>(`/databases/${id}`, {
      method: 'PUT',
      body: JSON.stringify({ maxGenerations })
    }),

  refreshRootCount: (id: string) =>
    fetchJson<DatabaseInfo>(`/databases/${id}/refresh`, { method: 'POST' }),

  calculateGenerations: (id: string) =>
    fetchJson<DatabaseInfo>(`/databases/${id}/calculate-generations`, { method: 'POST' }),

  getTreeStats: (id: string) =>
    fetchJson<TreeStats>(`/databases/${id}/stats`),

  getOnThisDay: (id: string, month?: number, day?: number) => {
    const params = new URLSearchParams();
    if (month !== undefined) params.set('month', String(month));
    if (day !== undefined) params.set('day', String(day));
    const qs = params.toString();
    return fetchJson<OnThisDayEvent[]>(`/databases/${id}/on-this-day${qs ? `?${qs}` : ''}`);
  },

  deleteDatabase: (id: string) =>
    fetchJson<void>(`/databases/${id}`, { method: 'DELETE' }),

  // Persons
  listPersons: (dbId: string, page = 1, limit = 50) =>
    fetchJson<SearchResult>(`/persons/${dbId}?page=${page}&limit=${limit}`),

  getPerson: (dbId: string, personId: string) =>
    fetchJson<PersonWithId>(`/persons/${dbId}/${personId}`),

  getPersonTree: (dbId: string, personId: string, depth = 5, direction = 'ancestors') =>
    fetchJson<TreeNode>(`/persons/${dbId}/${personId}/tree?depth=${depth}&direction=${direction}`),

  // Get external identities (FamilySearch, Ancestry, etc.) for a person
  getIdentities: (dbId: string, personId: string) =>
    fetchJson<{
      canonicalId: string;
      identities: Array<{
        source: string;
        externalId: string;
        url?: string;
      }>;
    }>(`/persons/${dbId}/${personId}/identities`),

  // Link an external identity to a person
  linkIdentity: (dbId: string, personId: string, source: string, externalId: string, url?: string) =>
    fetchJson<{ canonicalId: string; source: string; externalId: string }>(
      `/persons/${dbId}/${personId}/link`,
      {
        method: 'POST',
        body: JSON.stringify({ source, externalId, url })
      }
    ),

  // Sync person from FamilySearch (check for merges/redirects)
  syncFromFamilySearch: (dbId: string, personId: string) =>
    fetchJson<SyncFromFamilySearchResult>(
      `/persons/${dbId}/${personId}/sync`,
      { method: 'POST' }
    ),

  // Compare local data with FamilySearch for upload
  compareForUpload: (dbId: string, personId: string) =>
    fetchJson<UploadComparisonResult>(
      `/sync/${dbId}/${personId}/compare-for-upload`
    ),

  // Refresh person data from FamilySearch API
  refreshFromFamilySearch: (dbId: string, personId: string) =>
    fetchJson<RefreshFromFamilySearchResult>(
      `/sync/${dbId}/${personId}/refresh-from-familysearch`,
      { method: 'POST' }
    ),

  // Upload selected fields to FamilySearch
  uploadToFamilySearch: (dbId: string, personId: string, fields: string[]) =>
    fetchJson<UploadToFamilySearchResult>(
      `/sync/${dbId}/${personId}/upload-to-familysearch`,
      {
        method: 'POST',
        body: JSON.stringify({ fields })
      }
    ),

  // Compare local data with Ancestry for upload (vital info + photo)
  compareForAncestryUpload: (dbId: string, personId: string) =>
    fetchJson<AncestryUploadComparisonResult>(
      `/sync/${dbId}/${personId}/compare-for-ancestry-upload`
    ),

  // Upload photo to Ancestry
  uploadToAncestry: (dbId: string, personId: string, fields: string[]) =>
    fetchJson<UploadToFamilySearchResult>(
      `/sync/${dbId}/${personId}/upload-to-ancestry`,
      {
        method: 'POST',
        body: JSON.stringify({ fields })
      }
    ),

  // Local Overrides - Get all overrides for a person
  getPersonOverrides: (dbId: string, personId: string) =>
    fetchJson<PersonOverrides>(`/persons/${dbId}/${personId}/overrides`),

  // Local Overrides - Set or update an override
  setPersonOverride: (dbId: string, personId: string, data: SetOverrideRequest) =>
    fetchJson<LocalOverride>(`/persons/${dbId}/${personId}/override`, {
      method: 'PUT',
      body: JSON.stringify(data)
    }),

  // Local Overrides - Remove an override (revert to original)
  revertPersonOverride: (dbId: string, personId: string, data: RevertOverrideRequest) =>
    fetchJson<{ removed: boolean }>(`/persons/${dbId}/${personId}/override`, {
      method: 'DELETE',
      body: JSON.stringify(data)
    }),

  // Claims - Get all claims for a person
  getPersonClaims: (dbId: string, personId: string, predicate?: string) =>
    fetchJson<PersonClaim[]>(`/persons/${dbId}/${personId}/claims${predicate ? `?predicate=${predicate}` : ''}`),

  // Claims - Add a new claim
  addPersonClaim: (dbId: string, personId: string, predicate: string, value: string) =>
    fetchJson<{ claimId: string }>(`/persons/${dbId}/${personId}/claim`, {
      method: 'POST',
      body: JSON.stringify({ predicate, value })
    }),

  // Claims - Update a claim
  updatePersonClaim: (dbId: string, personId: string, claimId: string, value: string) =>
    fetchJson<{ updated: boolean }>(`/persons/${dbId}/${personId}/claim/${claimId}`, {
      method: 'PUT',
      body: JSON.stringify({ value })
    }),

  // Claims - Delete a claim
  deletePersonClaim: (dbId: string, personId: string, claimId: string) =>
    fetchJson<{ deleted: boolean }>(`/persons/${dbId}/${personId}/claim/${claimId}`, {
      method: 'DELETE'
    }),

  // Relationships - Add parent/spouse/child edge
  addRelationship: (dbId: string, personId: string, data: {
    type: 'parent' | 'spouse' | 'child';
    role?: 'father' | 'mother';
    targetId?: string;
    create?: { name: string; gender?: string };
  }) =>
    fetchJson<{
      personId: string;
      targetId: string;
      type: string;
      role?: string;
      created?: { id: string; name: string };
    }>(`/persons/${dbId}/${personId}/relationship`, {
      method: 'POST',
      body: JSON.stringify(data)
    }),

  // Relationships - Remove parent/spouse/child edge
  removeRelationship: (dbId: string, personId: string, type: 'parent' | 'spouse' | 'child', targetId: string) =>
    fetchJson<{ removed: boolean }>(`/persons/${dbId}/${personId}/relationship`, {
      method: 'DELETE',
      body: JSON.stringify({ type, targetId })
    }),

  // Search
  search: (dbId: string, params: SearchParams) => {
    const searchParams = new URLSearchParams();
    if (params.q) searchParams.set('q', params.q);
    if (params.location) searchParams.set('location', params.location);
    if (params.occupation) searchParams.set('occupation', params.occupation);
    if (params.birthAfter) searchParams.set('birthAfter', params.birthAfter);
    if (params.birthBefore) searchParams.set('birthBefore', params.birthBefore);
    if (params.generationMin !== undefined) searchParams.set('generationMin', params.generationMin.toString());
    if (params.generationMax !== undefined) searchParams.set('generationMax', params.generationMax.toString());
    if (params.hasPhoto) searchParams.set('hasPhoto', 'true');
    if (params.hasBio) searchParams.set('hasBio', 'true');
    if (params.page) searchParams.set('page', params.page.toString());
    if (params.limit) searchParams.set('limit', params.limit.toString());
    return fetchJson<SearchResult>(`/search/${dbId}?${searchParams}`);
  },

  // Path finding
  findPath: (dbId: string, source: string, target: string, method = 'shortest') =>
    fetchJson<PathResult>(`/path/${dbId}`, {
      method: 'POST',
      body: JSON.stringify({ source, target, method })
    }),

  // Indexer
  getIndexerStatus: () => fetchJson<IndexerStatus>('/indexer/status'),

  startIndexing: (options: IndexOptions) =>
    fetchJson<IndexerStatus>('/indexer/start', {
      method: 'POST',
      body: JSON.stringify(options)
    }),

  stopIndexing: () =>
    fetchJson<void>('/indexer/stop', { method: 'POST' }),

  // Export URLs (direct download)
  getExportTsvUrl: (dbId: string) => `${BASE_URL}/export/${dbId}/tsv`,
  getExportJsonUrl: (dbId: string) => `${BASE_URL}/export/${dbId}/json`,

  // Browser automation
  getBrowserStatus: () => fetchJson<BrowserStatus>('/browser/status'),

  getBrowserConfig: () => fetchJson<BrowserConfig>('/browser/config'),

  updateBrowserConfig: (config: Partial<BrowserConfig>) =>
    fetchJson<BrowserConfig>('/browser/config', {
      method: 'PUT',
      body: JSON.stringify(config)
    }),

  launchBrowser: () =>
    fetchJson<{ success: boolean; message: string }>('/browser/launch', { method: 'POST' }),

  checkBrowserRunning: () =>
    fetchJson<{ running: boolean }>('/browser/running'),

  connectBrowser: (cdpUrl?: string) =>
    fetchJson<BrowserStatus>('/browser/connect', {
      method: 'POST',
      body: JSON.stringify({ cdpUrl })
    }),

  disconnectBrowser: () =>
    fetchJson<{ connected: false }>('/browser/disconnect', { method: 'POST' }),

  openFamilySearchLogin: () =>
    fetchJson<{ url: string; isLoggedIn: boolean; message: string }>('/browser/login', {
      method: 'POST'
    }),

  scrapePerson: (personId: string) =>
    fetchJson<LegacyScrapedPersonData>(`/browser/scrape/${personId}`, { method: 'POST' }),

  getScrapedData: (personId: string) =>
    fetchJson<LegacyScrapedPersonData>(`/browser/scraped/${personId}`),

  hasPhoto: (personId: string) =>
    fetchJson<{ exists: boolean }>(`/browser/photos/${personId}/exists`),

  getPhotoUrl: (personId: string, cacheBuster?: string | number) =>
    `${BASE_URL}/browser/photos/${personId}${cacheBuster ? `?t=${cacheBuster}` : ''}`,

  // Augmentation (Wikipedia, custom data)
  getAugmentation: (personId: string) =>
    fetchJson<PersonAugmentation>(`/augment/${personId}`),

  linkWikipedia: (personId: string, url: string) =>
    fetchJson<PersonAugmentation>(`/augment/${personId}/wikipedia`, {
      method: 'POST',
      body: JSON.stringify({ url })
    }),

  updateAugmentation: (personId: string, data: Partial<PersonAugmentation>) =>
    fetchJson<PersonAugmentation>(`/augment/${personId}`, {
      method: 'PUT',
      body: JSON.stringify(data)
    }),

  hasWikiPhoto: (personId: string) =>
    fetchJson<{ exists: boolean }>(`/augment/${personId}/wiki-photo/exists`),

  getWikiPhotoUrl: (personId: string, cacheBuster?: string | number) =>
    `${BASE_URL}/augment/${personId}/wiki-photo${cacheBuster ? `?t=${cacheBuster}` : ''}`,

  // Ancestry linking
  linkAncestry: (personId: string, url: string) =>
    fetchJson<PersonAugmentation>(`/augment/${personId}/ancestry`, {
      method: 'POST',
      body: JSON.stringify({ url })
    }),

  hasAncestryPhoto: (personId: string) =>
    fetchJson<{ exists: boolean }>(`/augment/${personId}/ancestry-photo/exists`),

  getAncestryPhotoUrl: (personId: string, cacheBuster?: string | number) =>
    `${BASE_URL}/augment/${personId}/ancestry-photo${cacheBuster ? `?t=${cacheBuster}` : ''}`,

  // WikiTree linking
  linkWikiTree: (personId: string, url: string) =>
    fetchJson<PersonAugmentation>(`/augment/${personId}/wikitree`, {
      method: 'POST',
      body: JSON.stringify({ url })
    }),

  hasWikiTreePhoto: (personId: string) =>
    fetchJson<{ exists: boolean }>(`/augment/${personId}/wikitree-photo/exists`),

  getWikiTreePhotoUrl: (personId: string, cacheBuster?: string | number) =>
    `${BASE_URL}/augment/${personId}/wikitree-photo${cacheBuster ? `?t=${cacheBuster}` : ''}`,

  // FamilySearch photo (provider-specific, not primary)
  hasFsPhotoProvider: (personId: string) =>
    fetchJson<{ exists: boolean }>(`/augment/${personId}/familysearch-photo/exists`),

  getFsPhotoUrl: (personId: string, cacheBuster?: string | number) =>
    `${BASE_URL}/augment/${personId}/familysearch-photo${cacheBuster ? `?t=${cacheBuster}` : ''}`,

  // LinkedIn linking
  linkLinkedIn: (personId: string, url: string) =>
    fetchJson<PersonAugmentation>(`/augment/${personId}/linkedin`, {
      method: 'POST',
      body: JSON.stringify({ url })
    }),

  hasLinkedInPhoto: (personId: string) =>
    fetchJson<{ exists: boolean }>(`/augment/${personId}/linkedin-photo/exists`),

  getLinkedInPhotoUrl: (personId: string, cacheBuster?: string | number) =>
    `${BASE_URL}/augment/${personId}/linkedin-photo${cacheBuster ? `?t=${cacheBuster}` : ''}`,

  // Fetch photo from linked platform
  fetchPhotoFromPlatform: (personId: string, platform: string) =>
    fetchJson<PersonAugmentation>(`/augment/${personId}/fetch-photo/${platform}`, {
      method: 'POST'
    }),

  // Genealogy Providers
  listGenealogyProviders: () =>
    fetchJson<GenealogyProviderRegistry>('/genealogy-providers'),

  getGenealogyProvider: (id: string) =>
    fetchJson<GenealogyProviderConfig>(`/genealogy-providers/${id}`),

  createGenealogyProvider: (config: Partial<GenealogyProviderConfig>) =>
    fetchJson<GenealogyProviderConfig>('/genealogy-providers', {
      method: 'POST',
      body: JSON.stringify(config)
    }),

  updateGenealogyProvider: (id: string, config: Partial<GenealogyProviderConfig>) =>
    fetchJson<GenealogyProviderConfig>(`/genealogy-providers/${id}`, {
      method: 'PUT',
      body: JSON.stringify(config)
    }),

  deleteGenealogyProvider: (id: string) =>
    fetchJson<{ deleted: string }>(`/genealogy-providers/${id}`, { method: 'DELETE' }),

  testGenealogyProviderConnection: (id: string) =>
    fetchJson<{ success: boolean; message: string }>(`/genealogy-providers/${id}/test`, {
      method: 'POST'
    }),

  activateGenealogyProvider: (id: string) =>
    fetchJson<{ activeProvider: string }>(`/genealogy-providers/${id}/activate`, {
      method: 'POST'
    }),

  deactivateGenealogyProvider: () =>
    fetchJson<{ activeProvider: null }>('/genealogy-providers/deactivate', {
      method: 'POST'
    }),

  listGenealogyPlatforms: () =>
    fetchJson<Array<{ platform: PlatformType; name: string; authType: GenealogyAuthType }>>('/genealogy-providers/platforms'),

  // Provider person linking
  linkPersonToProvider: (personId: string, data: {
    providerId: string;
    platform: PlatformType;
    url: string;
    externalId?: string;
    confidence?: 'high' | 'medium' | 'low';
    matchedBy?: 'manual' | 'auto' | 'imported';
  }) =>
    fetchJson<PersonAugmentation>(`/augment/${personId}/provider-link`, {
      method: 'POST',
      body: JSON.stringify(data)
    }),

  unlinkPersonFromProvider: (personId: string, providerId: string) =>
    fetchJson<PersonAugmentation>(`/augment/${personId}/provider-link/${providerId}`, {
      method: 'DELETE'
    }),

  getPersonProviderLinks: (personId: string) =>
    fetchJson<ProviderPersonMapping[]>(`/augment/${personId}/provider-links`),

  // Favorites - Global (legacy, all databases)
  listFavorites: (page = 1, limit = 50) =>
    fetchJson<FavoritesList>(`/favorites?page=${page}&limit=${limit}`),

  getFavorite: (personId: string) =>
    fetchJson<FavoriteData | null>(`/favorites/${personId}`),

  addFavorite: (personId: string, whyInteresting: string, tags: string[] = []) =>
    fetchJson<PersonAugmentation>(`/favorites/${personId}`, {
      method: 'POST',
      body: JSON.stringify({ whyInteresting, tags })
    }),

  updateFavorite: (personId: string, whyInteresting: string, tags: string[] = []) =>
    fetchJson<PersonAugmentation>(`/favorites/${personId}`, {
      method: 'PUT',
      body: JSON.stringify({ whyInteresting, tags })
    }),

  removeFavorite: (personId: string) =>
    fetchJson<PersonAugmentation>(`/favorites/${personId}`, { method: 'DELETE' }),

  getFavoritesInDatabase: (dbId: string) =>
    fetchJson<FavoriteWithPerson[]>(`/favorites/in-database/${dbId}`),

  getFavoriteTags: () =>
    fetchJson<{ presetTags: string[]; allTags: string[] }>('/favorites/tags'),

  getSparseTree: (dbId: string, source: SparseTreeSource = 'favorites') =>
    fetchJson<SparseTreeResult>(`/favorites/sparse-tree/${dbId}?source=${source}`),

  // Favorites - Database-scoped (new)
  listDbFavorites: (dbId: string, page = 1, limit = 50) =>
    fetchJson<FavoritesList>(`/favorites/db/${dbId}?page=${page}&limit=${limit}`),

  getDbFavorite: (dbId: string, personId: string) =>
    fetchJson<FavoriteData | null>(`/favorites/db/${dbId}/${personId}`),

  addDbFavorite: (dbId: string, personId: string, whyInteresting: string, tags: string[] = []) =>
    fetchJson<{ favorite: FavoriteData }>(`/favorites/db/${dbId}/${personId}`, {
      method: 'POST',
      body: JSON.stringify({ whyInteresting, tags })
    }),

  updateDbFavorite: (dbId: string, personId: string, whyInteresting: string, tags: string[] = []) =>
    fetchJson<{ favorite: FavoriteData }>(`/favorites/db/${dbId}/${personId}`, {
      method: 'PUT',
      body: JSON.stringify({ whyInteresting, tags })
    }),

  removeDbFavorite: (dbId: string, personId: string) =>
    fetchJson<{ removed: boolean }>(`/favorites/db/${dbId}/${personId}`, { method: 'DELETE' }),

  getDbFavoriteTags: (dbId: string) =>
    fetchJson<{ presetTags: string[]; allTags: string[] }>(`/favorites/db/${dbId}/tags`),

  getDbSparseTree: (dbId: string, source: SparseTreeSource = 'favorites') =>
    fetchJson<SparseTreeResult>(`/favorites/db/${dbId}/sparse-tree?source=${source}`),

  // Ancestry Tree (FamilySearch-style visualization)
  getAncestryTree: (dbId: string, personId: string, depth = 4) =>
    fetchJson<AncestryTreeResult>(`/ancestry-tree/${dbId}/${personId}?depth=${depth}`),

  expandAncestryGeneration: (dbId: string, request: ExpandAncestryRequest, depth = 2) =>
    fetchJson<AncestryFamilyUnit>(`/ancestry-tree/${dbId}/expand?depth=${depth}`, {
      method: 'POST',
      body: JSON.stringify(request)
    }),

  // Built-in Providers (browser-based)
  listProviders: () =>
    fetchJson<{
      providers: Array<{
        provider: BuiltInProvider;
        displayName: string;
        loginUrl: string;
        treeUrlPattern: string;
        supportsMultipleTrees: boolean;
        rateLimitDefaults: { minDelayMs: number; maxDelayMs: number };
        config: UserProviderConfig;
      }>;
      registry: { providers: Record<BuiltInProvider, UserProviderConfig>; lastUpdated: string };
      browserConnected: boolean;
    }>('/scrape-providers'),

  getProvider: (provider: BuiltInProvider) =>
    fetchJson<{ config: UserProviderConfig; info: unknown }>(`/scrape-providers/${provider}`),

  updateProvider: (provider: BuiltInProvider, updates: Partial<UserProviderConfig>) =>
    fetchJson<UserProviderConfig>(`/scrape-providers/${provider}`, {
      method: 'PUT',
      body: JSON.stringify(updates)
    }),

  toggleProvider: (provider: BuiltInProvider, enabled: boolean) =>
    fetchJson<UserProviderConfig>(`/scrape-providers/${provider}/toggle`, {
      method: 'POST',
      body: JSON.stringify({ enabled })
    }),

  toggleBrowserScrape: (provider: BuiltInProvider, enabled: boolean) =>
    fetchJson<UserProviderConfig>(`/scrape-providers/${provider}/toggle-browser-scrape`, {
      method: 'POST',
      body: JSON.stringify({ enabled })
    }),

  confirmBrowserLogin: (provider: BuiltInProvider, loggedIn: boolean) =>
    fetchJson<UserProviderConfig>(`/scrape-providers/${provider}/confirm-browser-login`, {
      method: 'POST',
      body: JSON.stringify({ loggedIn })
    }),

  checkProviderSession: (provider: BuiltInProvider) =>
    fetchJson<ProviderSessionStatus>(`/scrape-providers/${provider}/check-session`, {
      method: 'POST'
    }),

  checkAllProviderSessions: () =>
    fetchJson<Record<BuiltInProvider, ProviderSessionStatus>>('/scrape-providers/check-all-sessions', {
      method: 'POST'
    }),

  openProviderLogin: (provider: BuiltInProvider) =>
    fetchJson<{ url: string }>(`/scrape-providers/${provider}/login`, {
      method: 'POST'
    }),

  openProviderLoginGoogle: (provider: BuiltInProvider) =>
    fetchJson<{ url: string }>(`/scrape-providers/${provider}/login-google`, {
      method: 'POST'
    }),

  listProviderTrees: (provider: BuiltInProvider) =>
    fetchJson<ProviderTreeInfo[]>(`/scrape-providers/${provider}/trees`),

  setProviderDefaultTree: (provider: BuiltInProvider, treeId?: string) =>
    fetchJson<UserProviderConfig>(`/scrape-providers/${provider}/default-tree`, {
      method: 'POST',
      body: JSON.stringify({ treeId })
    }),

  updateProviderRateLimits: (provider: BuiltInProvider, minDelayMs: number, maxDelayMs: number) =>
    fetchJson<UserProviderConfig>(`/scrape-providers/${provider}/rate-limit`, {
      method: 'PUT',
      body: JSON.stringify({ minDelayMs, maxDelayMs })
    }),

  scrapeFromProvider: (provider: BuiltInProvider, personId: string) =>
    fetchJson<ScrapedPersonData>(`/scrape-providers/${provider}/scrape/${personId}`, {
      method: 'POST'
    }),

  // Provider Credentials
  saveProviderCredentials: (provider: BuiltInProvider, credentials: { email?: string; username?: string; password: string }) =>
    fetchJson<CredentialsStatus>(`/scrape-providers/${provider}/credentials`, {
      method: 'POST',
      body: JSON.stringify(credentials)
    }),

  getProviderCredentialsStatus: (provider: BuiltInProvider) =>
    fetchJson<CredentialsStatus>(`/scrape-providers/${provider}/credentials`),

  deleteProviderCredentials: (provider: BuiltInProvider) =>
    fetchJson<{ deleted: boolean }>(`/scrape-providers/${provider}/credentials`, {
      method: 'DELETE'
    }),

  toggleAutoLogin: (provider: BuiltInProvider, enabled: boolean, method?: 'credentials' | 'google') =>
    fetchJson<UserProviderConfig>(`/scrape-providers/${provider}/toggle-auto-login`, {
      method: 'POST',
      body: JSON.stringify({ enabled, method })
    }),

  triggerAutoLogin: (provider: BuiltInProvider) =>
    fetchJson<{ loggedIn: boolean }>(`/scrape-providers/${provider}/auto-login`, {
      method: 'POST'
    }),

  // GEDCOM Import/Export
  getGedcomExportUrl: (dbId: string) => `${BASE_URL}/gedcom/export/${dbId}`,

  importGedcom: (content: string, dbName: string) =>
    fetchJson<{ dbId: string; personCount: number }>('/gedcom/import', {
      method: 'POST',
      body: JSON.stringify({ content, dbName })
    }),

  validateGedcom: (content: string) =>
    fetchJson<{ valid: boolean; errors: string[] }>('/gedcom/validate', {
      method: 'POST',
      body: JSON.stringify({ content })
    }),

  previewGedcom: (content: string) =>
    fetchJson<{
      header: { source?: string; version?: string };
      individualCount: number;
      familyCount: number;
      sampleIndividuals: Array<{ id: string; name: string; birthDate?: string; deathDate?: string }>;
    }>('/gedcom/preview', {
      method: 'POST',
      body: JSON.stringify({ content })
    }),

  // Sync
  compareAcrossProviders: (dbId: string, personId: string) =>
    fetchJson<ProviderComparison>(`/sync/${dbId}/${personId}/compare`),

  importPersonFromProvider: (dbId: string, personId: string, provider: BuiltInProvider, externalId?: string) =>
    fetchJson<unknown>(`/sync/${dbId}/${personId}/import`, {
      method: 'POST',
      body: JSON.stringify({ provider, externalId })
    }),

  pushToProvider: (dbId: string, personId: string, provider: BuiltInProvider) =>
    fetchJson<{ editUrl: string }>(`/sync/${dbId}/${personId}/push`, {
      method: 'POST',
      body: JSON.stringify({ provider })
    }),

  findMatchOnProvider: (dbId: string, personId: string, provider: BuiltInProvider) =>
    fetchJson<ScrapedPersonData | null>(`/sync/${dbId}/${personId}/find-match`, {
      method: 'POST',
      body: JSON.stringify({ provider })
    }),

  startDatabaseSync: (dbId: string, provider: BuiltInProvider, direction: 'import' | 'export' | 'both' = 'import') =>
    fetchJson<{ message: string; progressUrl: string }>(`/sync/database/${dbId}`, {
      method: 'POST',
      body: JSON.stringify({ provider, direction })
    }),

  // Multi-Platform Comparison
  getMultiPlatformComparison: (dbId: string, personId: string) =>
    fetchJson<MultiPlatformComparison>(`/sync/${dbId}/${personId}/multi-platform-compare`),

  refreshFromProvider: (dbId: string, personId: string, provider: BuiltInProvider) =>
    fetchJson<ProviderCache | null>(`/sync/${dbId}/${personId}/refresh-provider/${provider}`, {
      method: 'POST',
    }),

  // Apply Provider Data ("Use" buttons)
  // Set a provider's cached photo as the primary photo
  useProviderPhoto: (dbId: string, personId: string, provider: BuiltInProvider) =>
    fetchJson<{ photoPath: string; provider: string; message: string }>(
      `/persons/${dbId}/${personId}/use-photo/${provider}`,
      { method: 'POST' }
    ),

  // Apply a parent link from provider data (creates parent_edge and person record if needed)
  useProviderParent: (dbId: string, personId: string, parentType: 'father' | 'mother', provider: BuiltInProvider) =>
    fetchJson<{
      childId: string;
      parentId: string;
      parentType: string;
      parentName: string;
      provider: string;
      message: string;
    }>(
      `/persons/${dbId}/${personId}/use-parent`,
      {
        method: 'POST',
        body: JSON.stringify({ parentType, provider })
      }
    ),

  // Apply a field value from provider as a local override
  useProviderField: (dbId: string, personId: string, fieldName: string, provider: BuiltInProvider, value: string) =>
    fetchJson<LocalOverride>(
      `/persons/${dbId}/${personId}/use-field`,
      {
        method: 'PUT',
        body: JSON.stringify({ fieldName, provider, value })
      }
    ),

  // Relationship linking
  quickSearchPersons: (dbId: string, q: string) =>
    fetchJson<Array<{
      personId: string;
      displayName: string;
      gender: string;
      birthName: string | null;
      birthYear: number | null;
    }>>(`/persons/${dbId}/quick-search?q=${encodeURIComponent(q)}`),

  linkRelationship: (dbId: string, personId: string, relationshipType: RelationshipType, targetId?: string, newPerson?: { name: string; gender?: string }) =>
    fetchJson<{
      personId: string;
      targetId: string;
      relationshipType: RelationshipType;
      createdNew: boolean;
    }>(
      `/persons/${dbId}/${personId}/link-relationship`,
      {
        method: 'POST',
        body: JSON.stringify({ relationshipType, targetId, newPerson })
      }
    ),

  unlinkRelationship: (dbId: string, personId: string, relationshipType: RelationshipType, targetId: string) =>
    fetchJson<{ personId: string; targetId: string; relationshipType: RelationshipType }>(
      `/persons/${dbId}/${personId}/unlink-relationship`,
      {
        method: 'DELETE',
        body: JSON.stringify({ relationshipType, targetId })
      }
    ),

  // AI Discovery
  quickDiscovery: (dbId: string, sampleSize = 100, options?: { model?: string; excludeBiblical?: boolean; minBirthYear?: number; maxGenerations?: number; customPrompt?: string }) =>
    fetchJson<DiscoveryResult>(`/ai-discovery/${dbId}/quick`, {
      method: 'POST',
      body: JSON.stringify({ sampleSize, ...options })
    }),

  startDiscovery: (dbId: string, options?: { batchSize?: number; maxPersons?: number; model?: string }) =>
    fetchJson<{ runId: string; message: string }>(`/ai-discovery/${dbId}/start`, {
      method: 'POST',
      body: JSON.stringify(options || {})
    }),

  cancelDiscovery: (dbId: string) =>
    fetchJson<{ runId: string; message: string }>(`/ai-discovery/${dbId}/cancel`, {
      method: 'POST',
    }),

  getDiscoveryProgress: (runId: string) =>
    fetchJson<DiscoveryProgress>(`/ai-discovery/progress/${runId}`),

  applyDiscoveryCandidate: (dbId: string, personId: string, whyInteresting: string, tags: string[]) =>
    fetchJson<{ applied: boolean }>(`/ai-discovery/${dbId}/apply`, {
      method: 'POST',
      body: JSON.stringify({ personId, whyInteresting, tags })
    }),

  applyDiscoveryBatch: async (dbId: string, candidates: DiscoveryCandidate[]): Promise<{ applied: number }> => {
    const CHUNK_SIZE = 1000;
    let totalApplied = 0;
    for (let i = 0; i < candidates.length; i += CHUNK_SIZE) {
      const chunk = candidates.slice(i, i + CHUNK_SIZE);
      const result = await fetchJson<{ applied: number }>(`/ai-discovery/${dbId}/apply-batch`, {
        method: 'POST',
        body: JSON.stringify({ candidates: chunk })
      });
      totalApplied += result.applied;
    }
    return { applied: totalApplied };
  },

  dismissDiscoveryCandidate: (dbId: string, personId: string, whyInteresting?: string, suggestedTags?: string[]) =>
    fetchJson<{ success: boolean }>(`/ai-discovery/${dbId}/dismiss`, {
      method: 'POST',
      body: JSON.stringify({ personId, whyInteresting, suggestedTags })
    }),

  dismissDiscoveryBatch: async (dbId: string, candidates: Array<{ personId: string; whyInteresting?: string; suggestedTags?: string[] }>): Promise<{ dismissed: number }> => {
    const CHUNK_SIZE = 1000;
    let totalDismissed = 0;
    for (let i = 0; i < candidates.length; i += CHUNK_SIZE) {
      const chunk = candidates.slice(i, i + CHUNK_SIZE);
      const result = await fetchJson<{ dismissed: number }>(`/ai-discovery/${dbId}/dismiss-batch`, {
        method: 'POST',
        body: JSON.stringify({ candidates: chunk })
      });
      totalDismissed += result.dismissed;
    }
    return { dismissed: totalDismissed };
  },

  getDismissedCandidates: (dbId: string) =>
    fetchJson<{ dismissed: DismissedCandidate[]; count: number }>(`/ai-discovery/${dbId}/dismissed`),

  undoDismissCandidate: (dbId: string, personId: string) =>
    fetchJson<{ success: boolean }>(`/ai-discovery/${dbId}/dismissed/${personId}`, {
      method: 'DELETE'
    }),

  clearDismissedCandidates: (dbId: string) =>
    fetchJson<{ cleared: number }>(`/ai-discovery/${dbId}/dismissed`, {
      method: 'DELETE'
    }),

  // Test Runner
  getTestRunnerStatus: () =>
    fetchJson<TestRun | null>('/test-runner/status'),

  getTestReportStatus: () =>
    fetchJson<{ e2e: boolean; featureCoverage: boolean; codeCoverage: boolean }>('/test-runner/reports'),

  runTests: (type: 'unit' | 'e2e' | 'feature-coverage' | 'code-coverage') =>
    fetchJson<{ message: string; status: TestRun | null }>(`/test-runner/run/${type}`, {
      method: 'POST'
    }),

  stopTests: () =>
    fetchJson<{ stopped: boolean }>('/test-runner/stop', {
      method: 'POST'
    }),

  // Data Integrity
  getIntegritySummary: (dbId: string) =>
    fetchJson<IntegritySummary>(`/integrity/${dbId}`),

  getProviderCoverageGaps: (dbId: string, providers?: string[]) => {
    const params = providers?.length ? `?providers=${providers.join(',')}` : '';
    return fetchJson<ProviderCoverageGap[]>(`/integrity/${dbId}/coverage${params}`);
  },

  getParentLinkageGaps: (dbId: string, provider?: string) => {
    const params = provider ? `?provider=${provider}` : '';
    return fetchJson<ParentLinkageGap[]>(`/integrity/${dbId}/parents${params}`);
  },

  getOrphanedEdges: (dbId: string) =>
    fetchJson<OrphanedEdge[]>(`/integrity/${dbId}/orphans`),

  getStaleRecords: (dbId: string, days?: number) => {
    const params = days ? `?days=${days}` : '';
    return fetchJson<StaleRecord[]>(`/integrity/${dbId}/stale${params}`);
  },

  startBulkDiscovery: (dbId: string, provider: BuiltInProvider) =>
    fetchJson<{ message: string; eventsUrl: string }>(`/integrity/${dbId}/discover-all`, {
      method: 'POST',
      body: JSON.stringify({ provider }),
    }),

  cancelBulkDiscovery: (dbId: string) =>
    fetchJson<{ message: string }>(`/integrity/${dbId}/discover-all/cancel`, {
      method: 'POST',
    }),

  // Tree Auditor
  getAuditConfig: (dbId: string) =>
    fetchJson<AuditRunConfig>(`/audit/${dbId}/config`),

  getAuditRuns: (dbId: string) =>
    fetchJson<AuditRun[]>(`/audit/${dbId}/runs`),

  getAuditRunSummary: (dbId: string, runId: string) =>
    fetchJson<AuditSummary>(`/audit/${dbId}/${runId}`),

  startAudit: (dbId: string, config?: Partial<AuditRunConfig>) =>
    fetchJson<{ message: string; eventsUrl: string }>(`/audit/${dbId}/start`, {
      method: 'POST',
      body: JSON.stringify(config || {}),
    }),

  pauseAudit: (dbId: string, runId: string) =>
    fetchJson<{ message: string }>(`/audit/${dbId}/${runId}/pause`, {
      method: 'POST',
    }),

  resumeAudit: (dbId: string, runId: string) =>
    fetchJson<{ message: string }>(`/audit/${dbId}/${runId}/resume`, {
      method: 'POST',
    }),

  cancelAudit: (dbId: string, runId: string) =>
    fetchJson<{ message: string }>(`/audit/${dbId}/${runId}/cancel`, {
      method: 'POST',
    }),

  getAuditIssues: (dbId: string, filters?: Record<string, string>) => {
    const params = filters ? `?${new URLSearchParams(filters)}` : '';
    return fetchJson<AuditIssue[]>(`/audit/${dbId}/issues${params}`);
  },

  acceptAuditIssue: (dbId: string, issueId: string) =>
    fetchJson<{ message: string }>(`/audit/${dbId}/issues/${issueId}/accept`, {
      method: 'POST',
    }),

  rejectAuditIssue: (dbId: string, issueId: string) =>
    fetchJson<{ message: string }>(`/audit/${dbId}/issues/${issueId}/reject`, {
      method: 'POST',
    }),

  bulkAcceptAuditIssues: (dbId: string, issueIds: string[]) =>
    fetchJson<{ accepted: number }>(`/audit/${dbId}/issues/accept`, {
      method: 'POST',
      body: JSON.stringify({ issueIds }),
    }),

  bulkRejectAuditIssues: (dbId: string, issueIds: string[]) =>
    fetchJson<{ rejected: number }>(`/audit/${dbId}/issues/reject`, {
      method: 'POST',
      body: JSON.stringify({ issueIds }),
    }),

  getAuditChanges: (dbId: string) =>
    fetchJson<AuditChange[]>(`/audit/${dbId}/changes`),

  undoAuditChange: (dbId: string, changeId: string) =>
    fetchJson<{ message: string }>(`/audit/${dbId}/changes/${changeId}/undo`, {
      method: 'POST',
    }),

  auditPath: (dbId: string, personIds: string[]) =>
    fetchJson<{ runId: string; issues: AuditIssue[]; personsChecked: number }>(`/audit/${dbId}/path-audit`, {
      method: 'POST',
      body: JSON.stringify({ personIds }),
    }),

  getAuditIssueOverlay: (dbId: string) =>
    fetchJson<{
      issues: Record<string, { count: number; maxSeverity: string; types: string[] }>;
      auditedPersonIds: string[];
    }>(`/audit/${dbId}/issue-overlay`),

  // Ancestry Hints Automation
  processAncestryHints: (dbId: string, personId: string) =>
    fetchJson<AncestryHintResult>(`/ancestry-hints/${dbId}/${personId}`, {
      method: 'POST',
    }),

  getAncestryHintsStatus: () =>
    fetchJson<{ running: boolean; operationId: string | null }>('/ancestry-hints/status'),

  cancelAncestryHints: (dbId: string) =>
    fetchJson<{ message: string }>(`/ancestry-hints/${dbId}/cancel`, {
      method: 'POST',
    }),

  // Ancestry Update Automation
  getAncestryUpdateStatus: () =>
    fetchJson<AncestryUpdateStatus>('/ancestry-update/status'),

  cancelAncestryUpdate: (dbId: string) =>
    fetchJson<{ message: string }>(`/ancestry-update/${dbId}/cancel`, {
      method: 'POST',
    }),

  validateAncestryUpdateRoot: (dbId: string, personId: string) =>
    fetchJson<{ valid: boolean; hasAncestryLink: boolean; personName: string }>(
      `/ancestry-update/${dbId}/validate/${personId}`
    ),

  // Migration Map
  getAncestryMapData: (dbId: string, personId: string, depth = 8) =>
    fetchJson<MapData>(`/map/${dbId}/${personId}?depth=${depth}`),

  getSparseTreeMapData: (dbId: string) =>
    fetchJson<MapData>(`/map/${dbId}/sparse`),

  getGeocodeStats: () =>
    fetchJson<{ resolved: number; pending: number; notFound: number; error: number; total: number }>('/map/geocode/stats'),
};

export { deathsApi } from './deaths-api';
export type { DeathInfo, DeathListItem, DeathListResult } from './deaths-api';

// Test Runner types
export interface TestRun {
  id: string;
  type: string;
  status: 'running' | 'completed' | 'failed' | 'stopped';
  startTime: string;
  endTime?: string;
  exitCode?: number;
}

// Browser types
export interface BrowserStatus {
  connected: boolean;
  cdpUrl: string;
  cdpPort: number;
  pageCount: number;
  pages: Array<{ url: string; title: string }>;
  familySearchLoggedIn: boolean;
  browserProcessRunning: boolean;
  autoConnect: boolean;
  browserSource: 'shared' | 'own' | 'none';
}

export interface BrowserConfig {
  cdpPort: number;
  sharedCdpPorts: number[];
  preferSharedBrowser: boolean;
  autoConnect: boolean;
}

// AI Discovery types
export interface DiscoveryCandidate {
  personId: string;
  externalId?: string;
  name: string;
  lifespan: string;
  birthPlace?: string;
  deathPlace?: string;
  occupations?: string[];
  bio?: string;
  whyInteresting: string;
  suggestedTags: string[];
  confidence: 'high' | 'medium' | 'low';
}

export interface DiscoveryResult {
  dbId: string;
  candidates: DiscoveryCandidate[];
  totalAnalyzed: number;
  runId: string;
}

export interface DiscoveryProgress {
  status: 'pending' | 'running' | 'completed' | 'failed' | 'cancelled';
  totalPersons: number;
  analyzedPersons: number;
  candidatesFound: number;
  currentBatch: number;
  totalBatches: number;
  error?: string;
}

export interface DismissedCandidate {
  personId: string;
  aiReason: string | null;
  aiTags: string[];
  dismissedAt: string;
}

// FamilySearch sync result
export interface SyncFromFamilySearchResult {
  canonicalId: string;
  originalFsId: string;
  currentFsId: string;
  wasRedirected: boolean;
  isDeleted?: boolean;
  newFsId?: string;
  survivingPersonName?: string;
}

// FamilySearch refresh result (from API instead of scraping)
export interface RefreshFromFamilySearchResult {
  success: boolean;
  wasRedirected?: boolean;
  originalFsId?: string;
  currentFsId?: string;
  newFsId?: string;
  error?: string;
  lastRefreshed?: string;
}

// FamilySearch upload comparison types
export interface FieldDifference {
  field: string;           // 'name', 'birthDate', 'alternateNames', etc.
  label: string;           // Human-readable label
  localValue: string | string[] | null;
  fsValue: string | string[] | null;
  canUpload: boolean;      // Whether this field can be pushed to FS
}

export interface PhotoComparison {
  localPhotoUrl: string | null;
  localPhotoPath: string | null;
  fsHasPhoto: boolean;
  photoDiffers: boolean;
}

export interface UploadComparisonResult {
  differences: FieldDifference[];
  photo: PhotoComparison;
  fsData: {
    name: string;
    birthDate?: string;
    birthPlace?: string;
    deathDate?: string;
    deathPlace?: string;
    alternateNames: string[];
  };
  localData: {
    name: string;
    birthDate?: string;
    birthPlace?: string;
    deathDate?: string;
    deathPlace?: string;
    alternateNames: string[];
  };
}

export interface UploadToFamilySearchRequest {
  fields: string[];  // Selected fields to upload
}

export interface UploadToFamilySearchResult {
  success: boolean;
  uploaded: string[];
  errors: Array<{ field: string; error: string }>;
  photoSynced?: boolean; // True if photo was synced to local FS cache after upload
}

// Ancestry upload comparison types
export interface AncestryUploadComparisonResult {
  differences: FieldDifference[];
  photo: PhotoComparison;
  ancestryData: {
    name?: string;
    birthDate?: string;
    birthPlace?: string;
    deathDate?: string;
    deathPlace?: string;
  };
  localData: {
    name?: string;
    birthDate?: string;
    birthPlace?: string;
    deathDate?: string;
    deathPlace?: string;
  };
}

// Legacy scraped data format (from browser scraper.service.ts)
export interface LegacyScrapedPersonData {
  id: string;
  photoUrl?: string;
  photoPath?: string;
  fullName?: string;
  birthDate?: string;
  birthPlace?: string;
  deathDate?: string;
  deathPlace?: string;
  scrapedAt: string;
}

// Local Override types
export interface LocalOverride {
  overrideId: string;
  entityType: string;
  entityId: string;
  fieldName: string;
  originalValue: string | null;
  overrideValue: string | null;
  reason?: string;
  source?: string;
  createdAt: string;
  updatedAt: string;
}

export interface PersonOverrides {
  personOverrides: LocalOverride[];
  eventOverrides: LocalOverride[];
  claimOverrides: LocalOverride[];
}

export interface SetOverrideRequest {
  entityType: 'person' | 'vital_event' | 'claim';
  entityId?: string;
  fieldName: string;
  value: string | null;
  originalValue: string | null;
  reason?: string;
  source?: string;
}

export interface RevertOverrideRequest {
  entityType: 'person' | 'vital_event' | 'claim';
  entityId?: string;
  fieldName: string;
}

export interface PersonClaim {
  claimId: string;
  predicate: string;
  value: string;
  source: string;
  isOverridden: boolean;
  originalValue?: string;
}

// Re-export shared types
export type {
  PersonAugmentation,
  PlatformReference,
  PersonPhoto,
  PersonDescription,
  PlatformType,
  GenealogyProviderConfig,
  GenealogyProviderRegistry,
  ProviderPersonMapping,
  GenealogyAuthType,
  FavoriteData,
  FavoritesList,
  FavoriteWithPerson,
  SparseTreeNode,
  SparseTreeResult,
  AncestryTreeResult,
  AncestryFamilyUnit,
  AncestryPersonCard,
  ExpandAncestryRequest,
  BuiltInProvider,
  ProviderSessionStatus,
  UserProviderConfig,
  ProviderComparison,
  ScrapedPersonData,
  SyncProgress,
  CredentialsStatus,
  AutoLoginMethod,
  MultiPlatformComparison,
  ProviderCache,
  FieldComparison,
  ComparisonStatus,
  ProviderLinkInfo,
  PersonDetailViewMode,
  IntegritySummary,
  ProviderCoverageGap,
  ParentLinkageGap,
  OrphanedEdge,
  StaleRecord,
  BulkDiscoveryProgress,
  AncestryHintResult,
  AncestryHintProgress,
  AncestryUpdateProgress,
  AncestryUpdateStatus,
  MapData,
  MapPerson,
  MapCoords,
  GeocodeProgress,
} from '@fsf/shared';
