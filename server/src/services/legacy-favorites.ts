import { opendir, readFile, stat } from 'node:fs/promises';
import path from 'node:path';
import type { FavoriteData, PersonAugmentation } from '@fsf/shared';
import { AUGMENT_DIR } from '../utils/paths.js';

interface LegacyFavorite {
  personId: string;
  augmentation: PersonAugmentation;
  favorite: FavoriteData;
  updatedAt: string;
}

const cachedFiles = new Map<string, { signature: string; record: LegacyFavorite | null }>();

function asIsoDate(value: string | undefined): string | undefined {
  const time = value ? Date.parse(value) : NaN;
  return Number.isFinite(time) ? new Date(time).toISOString() : undefined;
}

async function readLegacyFavoriteFile(name: string): Promise<LegacyFavorite | null> {
  const file = path.join(AUGMENT_DIR, name);
  try {
    const { ino, size, mtimeNs, ctimeNs } = await stat(file, { bigint: true });
    const signature = `${ino}:${size}:${mtimeNs}:${ctimeNs}`;
    const cached = cachedFiles.get(name);
    if (cached?.signature === signature) return cached.record;

    const augmentation: PersonAugmentation = JSON.parse(await readFile(file, 'utf8'));
    const saved = augmentation?.favorite;
    const record = saved?.isFavorite === true ? {
      personId: path.basename(name, '.json'),
      augmentation,
      favorite: {
        isFavorite: true,
        whyInteresting: typeof saved.whyInteresting === 'string' ? saved.whyInteresting : '',
        tags: Array.isArray(saved.tags) ? saved.tags.filter(tag => typeof tag === 'string') : [],
        addedAt: asIsoDate(saved.addedAt) ?? '',
      },
      updatedAt: asIsoDate(augmentation.updatedAt) ?? asIsoDate(saved.addedAt) ?? '',
    } : null;
    cachedFiles.set(name, { signature, record });
    return record;
  } catch {
    cachedFiles.delete(name);
    return null;
  }
}

export async function readLegacyFavoriteFiles(): Promise<LegacyFavorite[]> {
  const directory = await opendir(AUGMENT_DIR).catch((error: NodeJS.ErrnoException) => {
    if (error.code === 'ENOENT') return null;
    throw error;
  });
  if (!directory) {
    cachedFiles.clear();
    return [];
  }

  const seen = new Set<string>();
  const favorites: LegacyFavorite[] = [];
  for await (const file of directory) {
    if (!file.isFile() || !/^[\w:-]+\.json$/.test(file.name)) continue;
    seen.add(file.name);
    const favorite = await readLegacyFavoriteFile(file.name);
    if (favorite) favorites.push(favorite);
  }
  for (const name of cachedFiles.keys()) {
    if (!seen.has(name)) cachedFiles.delete(name);
  }
  return favorites;
}
