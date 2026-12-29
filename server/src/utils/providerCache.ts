import fs from 'fs';
import path from 'path';
import type { BuiltInProvider, ProviderCache } from '@fsf/shared';
import { ensureDir, getLocalPhotoSuffix, PROVIDER_CACHE_DIR, requireFileId, resolveInside } from './paths.js';

/**
 * Get the photo filename suffix for a provider (e.g., '-ancestry', '-wikitree')
 */
export function getPhotoSuffix(provider: BuiltInProvider): string {
  return `-${getLocalPhotoSuffix(provider)}`;
}

export function resolveProviderCacheFile(provider: string, externalId: string): string {
  const directory = resolveInside(PROVIDER_CACHE_DIR, requireFileId(provider));
  return resolveInside(directory, `${requireFileId(externalId)}.json`);
}

/**
 * Read cached provider data from the file system.
 * Returns null if the cache file doesn't exist or can't be parsed.
 */
export function getCachedProviderData(provider: BuiltInProvider, externalId: string): ProviderCache | null {
  const cachePath = resolveProviderCacheFile(provider, externalId);

  if (!fs.existsSync(cachePath)) return null;

  const content = fs.readFileSync(cachePath, 'utf-8');
  return JSON.parse(content) as ProviderCache;
}

/** Save provider data to cache. */
export function saveProviderCache(cache: ProviderCache): void {
  const cachePath = resolveProviderCacheFile(cache.provider, cache.externalId);
  ensureDir(path.dirname(cachePath));
  fs.writeFileSync(cachePath, JSON.stringify(cache, null, 2));
}
