#!/usr/bin/env npx tsx
import fs from 'node:fs';
import path from 'node:path';
import { postgresService } from '../server/src/db/postgres.service.js';
import { idMappingService } from '../server/src/services/id-mapping.service.js';
import { PHOTO_EXTENSIONS, PHOTO_MIME_TYPES } from '../server/src/utils/photo-formats.js';
import { parseCliArgs } from './utils/args.js';

const DATA_DIR = path.resolve('data');
const PHOTOS_DIR = path.join(DATA_DIR, 'photos');
const BLOBS_DIR = path.join(DATA_DIR, 'blobs');
const LEGACY_NAME = /^([a-z\d]{4}-[a-z\d]{3})(-[a-z\d-]+)?\.(jpg|jpeg|png|gif|webp)$/i;
const PERSON_ID = /^[0-9A-HJKMNP-TV-Z]{26}$/;

function stat(file: string) {
  return fs.lstatSync(file, { throwIfNoEntry: false });
}

/** Resolve links only to regular files inside the given storage directory. */
function storedFile(directory: string, file: string): string | undefined {
  if (!file.startsWith(directory + path.sep) || !fs.existsSync(file)) return undefined;
  const resolved = fs.realpathSync(file);
  const root = fs.realpathSync(directory);
  return resolved.startsWith(root + path.sep) && stat(resolved)?.isFile() ? resolved : undefined;
}

interface MediaPhoto {
  person_id: string;
  source: string;
  path: string;
  mime_type: string | null;
}

async function migrate(dryRun: boolean) {
  const media = await postgresService.queryAll<MediaPhoto>(`
    SELECT m.person_id, m.source, b.path, b.mime_type
    FROM media m JOIN blob b ON b.blob_hash = m.blob_hash
    ORDER BY m.is_primary DESC, m.created_at, m.media_id
  `);
  const entries = fs.existsSync(PHOTOS_DIR) ? fs.readdirSync(PHOTOS_DIR, { withFileTypes: true }) : [];
  const legacy = entries.flatMap(entry => {
    const match = LEGACY_NAME.exec(entry.name);
    if (!match || !(entry.isFile() || entry.isSymbolicLink())) return [];
    return [{ entry, externalId: match[1], suffix: (match[2] ?? '').toLowerCase(), extension: match[3].toLowerCase() }];
  });
  const externalIds = [...new Set(legacy.flatMap(({ externalId }) => [externalId, externalId.toUpperCase()]))];
  const canonicalIds = await idMappingService.batchGetCanonicalIds('familysearch', externalIds);
  const names = new Set(entries.map(entry => entry.name));
  let renamed = 0;
  let restored = 0;
  const retainedLinks = new Set<string>();
  const linkEntries = entries.filter(entry => entry.isSymbolicLink());
  const linkTargets = new Set(linkEntries.map(entry =>
    path.resolve(PHOTOS_DIR, fs.readlinkSync(path.join(PHOTOS_DIR, entry.name)))));

  // Materialize aliases first so their canonical copies survive moving the original targets.
  function moveLegacy(photo: typeof legacy[number]) {
    const { entry, externalId, suffix, extension } = photo;
    const personId = canonicalIds.get(externalId) ?? canonicalIds.get(externalId.toUpperCase());
    const from = path.join(PHOTOS_DIR, entry.name);
    const source = storedFile(PHOTOS_DIR, from);
    if (!personId || !PERSON_ID.test(personId) || !source) {
      console.log(`Skipped ${entry.name}: no canonical ID or local photo file`);
      return;
    }
    const filename = `${personId}${suffix}.${extension}`;
    const destination = path.join(PHOTOS_DIR, filename);
    if (names.has(filename) || stat(destination)) {
      console.log(`Skipped ${entry.name}: ${filename} already exists`);
      return;
    }
    const keepOriginal = entry.isSymbolicLink() ? linkTargets.has(from) : retainedLinks.has(source);
    if (!dryRun) {
      try {
        // Unlike rename, link fails if a destination appears after the check.
        fs.linkSync(source, destination);
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error;
        console.log(`Skipped ${entry.name}: ${filename} already exists`);
        return;
      }
      if (!keepOriginal) fs.unlinkSync(from);
    }
    if (!keepOriginal) names.delete(entry.name);
    names.add(filename);
    console.log(`${dryRun ? 'Would migrate' : 'Migrated'} ${entry.name} to ${filename}${keepOriginal ? ' (kept original for another photo link)' : ''}`);
    renamed++;
  }

  for (const photo of legacy.filter(photo => photo.entry.isSymbolicLink())) moveLegacy(photo);
  for (const entry of linkEntries) {
    if (!names.has(entry.name)) continue;
    const target = storedFile(PHOTOS_DIR, path.join(PHOTOS_DIR, entry.name));
    if (target) retainedLinks.add(target);
  }
  for (const photo of legacy.filter(photo => photo.entry.isFile())) moveLegacy(photo);

  for (const photo of media) {
    const source = photo.source.toLowerCase();
    if (!PERSON_ID.test(photo.person_id) || !/^[a-z\d-]+$/.test(source)) continue;
    const suffix = source === 'wikipedia' ? '-wiki' : source === 'generic' || source === 'local' ? '' : `-${source}`;
    const basename = `${photo.person_id}${suffix}`;
    const existing = PHOTO_EXTENSIONS.some(extension => names.has(`${basename}.${extension}`) ||
      // The retired mover recorded both unsuffixed and suffixed FamilySearch photos under the same source.
      (source === 'familysearch' && names.has(`${photo.person_id}.${extension}`)));
    if (existing) continue;
    const extension = PHOTO_EXTENSIONS.find(candidate => photo.mime_type
      ? PHOTO_MIME_TYPES[candidate] === photo.mime_type
      : path.extname(photo.path).toLowerCase() === `.${candidate}`);
    if (!extension) continue;
    const blob = storedFile(BLOBS_DIR, path.resolve(DATA_DIR, photo.path));
    if (!blob) {
      console.log(`Skipped ${basename}: blob file is missing or outside blob storage`);
      continue;
    }
    const filename = `${basename}.${extension}`;
    if (!dryRun) {
      fs.mkdirSync(PHOTOS_DIR, { recursive: true });
      try {
        fs.copyFileSync(blob, path.join(PHOTOS_DIR, filename), fs.constants.COPYFILE_EXCL);
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error;
        console.log(`Skipped blob for ${basename}: ${filename} already exists`);
        continue;
      }
    }
    names.add(filename);
    console.log(`${dryRun ? 'Would restore' : 'Restored'} ${filename} from blob storage`);
    restored++;
  }
  console.log(`${renamed} renamed, ${restored} restored${dryRun ? ' (dry run)' : ''}`);
}

const args = parseCliArgs(process.argv.slice(2), { 'dry-run': { type: 'boolean' } },
  'Usage: npx tsx scripts/migrate-photo-filenames.ts [--dry-run]') as { _: string[]; 'dry-run'?: boolean };
if (args._.length) {
  console.error('Unexpected positional arguments. Run with --help for usage.');
  process.exitCode = 1;
} else {
  await migrate(args['dry-run'] === true).catch(error => {
    console.error('Photo migration failed:', error.message);
    process.exitCode = 1;
  }).finally(() => postgresService.closeDb());
}
