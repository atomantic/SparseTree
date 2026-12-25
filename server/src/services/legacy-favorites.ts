import { opendir, readFile } from 'node:fs/promises';
import path from 'path';
import type { FavoriteData, PersonAugmentation } from '@fsf/shared';
import { AUGMENT_DIR } from '../utils/paths.js';

export async function readLegacyFavoriteFiles() {
  const favorites: { personId: string; augmentation: PersonAugmentation; favorite: FavoriteData }[] = [];
  const directory = await opendir(AUGMENT_DIR).catch((error: NodeJS.ErrnoException) => {
    if (error.code === 'ENOENT') return null;
    throw error;
  });
  if (!directory) return favorites;

  for await (const file of directory) {
    if (!file.isFile() || !/^[\w:-]+\.json$/.test(file.name)) continue;

    let augmentation: PersonAugmentation;
    try {
      augmentation = JSON.parse(await readFile(path.join(AUGMENT_DIR, file.name), 'utf8'));
    } catch {
      continue;
    }
    if (augmentation?.favorite?.isFavorite !== true) continue;
    favorites.push({ personId: path.basename(file.name, '.json'), augmentation, favorite: augmentation.favorite });
  }
  return favorites;
}
