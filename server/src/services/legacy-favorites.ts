import fs from 'fs';
import path from 'path';
import type { PersonAugmentation } from '@fsf/shared';
import { AUGMENT_DIR } from '../utils/paths.js';

export function readLegacyFavoriteFiles() {
  if (!fs.existsSync(AUGMENT_DIR)) return [];

  return fs.readdirSync(AUGMENT_DIR, { withFileTypes: true }).flatMap(file => {
    if (!file.isFile() || !file.name.endsWith('.json')) return [];

    let augmentation: PersonAugmentation;
    try {
      augmentation = JSON.parse(fs.readFileSync(path.join(AUGMENT_DIR, file.name), 'utf8'));
    } catch {
      return [];
    }
    if (augmentation?.favorite?.isFavorite !== true) return [];
    return [{ personId: file.name.slice(0, -5), augmentation, favorite: augmentation.favorite }];
  });
}
