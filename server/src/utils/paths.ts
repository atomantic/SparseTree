import fs from 'fs';
import path from 'path';
import { PHOTO_EXTENSIONS, type PhotoExtension } from './photo-formats.ts';

export const DATA_DIR = path.resolve(import.meta.dirname, '../../../data');
export const PHOTOS_DIR = path.join(DATA_DIR, 'photos');
export const AUGMENT_DIR = path.join(DATA_DIR, 'augment');
export const PROVIDER_CACHE_DIR = path.join(DATA_DIR, 'provider-cache');

export class InvalidPathError extends Error {
  constructor(message = 'Invalid file path') {
    super(message);
    this.name = 'InvalidPathError';
  }
}

/** Resolve relative segments to a strict lexical descendant of a trusted directory. */
export function resolveInside(baseDir: string, ...segments: string[]): string {
  const base = path.resolve(baseDir);
  if (segments.some(segment => path.posix.isAbsolute(segment) || path.win32.isAbsolute(segment) || segment.includes('\0'))) {
    throw new InvalidPathError();
  }

  const resolved = path.resolve(base, ...segments);
  const prefix = base.endsWith(path.sep) ? base : base + path.sep;
  if (resolved === base || !resolved.startsWith(prefix)) {
    throw new InvalidPathError();
  }
  return resolved;
}

/** Require an identifier that can be used as a single file or directory name. */
export function requireFileId(id: string): string {
  if (typeof id !== 'string' || !id || id === '.' || id === '..' || /[/\\\0]/.test(id)) {
    throw new InvalidPathError('Invalid file identifier');
  }
  if (process.platform === 'win32') {
    const stem = id.split('.', 1)[0].trimEnd();
    if (
      /[\u0000-\u001f<>:"|?*]/.test(id) || /[. ]$/.test(id) ||
      /^(?:con|prn|aux|nul|com[1-9¹²³]|lpt[1-9¹²³])$/i.test(stem)
    ) {
      throw new InvalidPathError('Invalid file identifier');
    }
  }
  return id;
}

export type PhotoSource = 'familysearch' | 'ancestry' | 'wikitree' | 'wiki' | 'generic' | 'linkedin';
type PhotoLookupSource = PhotoSource | '23andme' | 'findagrave';

export const BROWSER_PHOTO_SOURCES = [
  'generic', 'familysearch', 'wiki', 'ancestry', 'wikitree', 'linkedin', '23andme', 'findagrave',
] as const;

export interface LocalPhoto<Source extends PhotoLookupSource = PhotoSource> {
  source: Source;
  path: string;
  extension: PhotoExtension;
}

const PHOTO_SUFFIXES: Record<PhotoLookupSource, string> = {
  familysearch: 'familysearch',
  ancestry: 'ancestry',
  wikitree: 'wikitree',
  wiki: 'wiki',
  generic: '',
  linkedin: 'linkedin',
  '23andme': '23andme',
  findagrave: 'findagrave',
};

const PHOTO_ROUTE_SUFFIXES: Partial<Record<PhotoSource, string>> = {
  familysearch: 'familysearch',
  ancestry: 'ancestry',
  wikitree: 'wikitree',
  wiki: 'wiki',
  linkedin: 'linkedin',
};

export function getLocalPhotoSuffix(source: PhotoLookupSource): string {
  return PHOTO_SUFFIXES[source];
}

/** Create directory if it doesn't exist */
export function ensureDir(dir: string): void {
  if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
}

// Ensure core directories exist
for (const dir of [DATA_DIR, PHOTOS_DIR, AUGMENT_DIR, PROVIDER_CACHE_DIR]) {
  ensureDir(dir);
}

/**
 * Check if a photo file exists for a person in a supported format.
 * Returns the full path if found, null otherwise.
 */
export function findPhoto(personId: string, suffix?: string): string | null {
  return resolvePhotoFile(personId, suffix || '', PHOTOS_DIR)?.path ?? null;
}

/** Answers whether a photo file is present; `fs.existsSync` or a `readPhotoIndex` lookup. */
export type PhotoExists = (photoPath: string) => boolean;

/**
 * List the photo directory once so that many lookups need no further filesystem calls.
 * Names match exactly, which is safe because photo writers use lowercase extensions.
 */
export async function readPhotoIndex(photosDir = PHOTOS_DIR): Promise<PhotoExists> {
  const entries = await fs.promises.readdir(photosDir, { withFileTypes: true })
    .catch((error: NodeJS.ErrnoException) => {
      if (error.code === 'ENOENT') return [];
      throw error;
    });
  const names = new Set(await Promise.all(entries.map(entry => {
    if (!entry.isSymbolicLink()) return entry.name;
    // Like existsSync, ignore links whose target cannot be reached.
    return fs.promises.access(path.join(photosDir, entry.name)).then(() => entry.name, () => '');
  })));
  return photoPath => names.has(path.basename(photoPath));
}

/**
 * Find the first available local photo according to the caller's source priority.
 * For each source, prefer jpg then png before older formats.
 */
export function findLocalPhoto<Source extends PhotoLookupSource>(
  personId: string,
  sources: readonly Source[],
  photosDir = PHOTOS_DIR,
  exists: PhotoExists = fs.existsSync,
): LocalPhoto<Source> | null {
  for (const source of sources) {
    const photo = resolvePhotoFile(personId, getLocalPhotoSuffix(source), photosDir, exists);
    if (photo) return { source, ...photo };
  }
  return null;
}

/** Check whether a local photo exists for a particular source. */
export function hasLocalPhoto(personId: string, source: PhotoLookupSource, photosDir = PHOTOS_DIR): boolean {
  return resolvePhotoFile(personId, getLocalPhotoSuffix(source), photosDir) !== null;
}

function resolvePhotoFile(
  personId: string,
  suffix: string,
  photosDir: string,
  exists: PhotoExists = fs.existsSync,
): { path: string; extension: PhotoExtension } | null {
  const id = requireFileId(personId);
  const base = suffix ? `${id}-${requireFileId(suffix)}` : id;
  for (const extension of PHOTO_EXTENSIONS) {
    const photoPath = resolveInside(photosDir, `${base}.${extension}`);
    if (exists(photoPath)) return { path: photoPath, extension };
  }
  return null;
}

/** Remove the stale alternate extension after a replacement photo is written. */
export function removeOtherPhotoExtension(
  personId: string,
  source: PhotoLookupSource,
  extension: PhotoExtension,
  photosDir = PHOTOS_DIR,
): void {
  const id = requireFileId(personId);
  const suffix = getLocalPhotoSuffix(source);
  const base = suffix ? `${id}-${requireFileId(suffix)}` : id;
  for (const otherExtension of PHOTO_EXTENSIONS) {
    if (otherExtension === extension) continue;
    const otherPath = resolveInside(photosDir, `${base}.${otherExtension}`);
    if (fs.existsSync(otherPath)) fs.unlinkSync(otherPath);
  }
}

/**
 * Build the API route that serves a local photo. Pass an empty apiPrefix for
 * client-relative routes used by the upload comparison services.
 */
export function localPhotoRoute(personId: string, source: PhotoSource, apiPrefix = '/api'): string {
  if (source === 'generic') return `${apiPrefix}/browser/photos/${personId}`;

  const routeSuffix = PHOTO_ROUTE_SUFFIXES[source];
  if (!routeSuffix) throw new Error(`No photo route is configured for ${source}`);
  return `${apiPrefix}/augment/${personId}/${routeSuffix}-photo`;
}
