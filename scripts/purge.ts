#!/usr/bin/env npx tsx
/**
 * Purge records pertaining to specific IDs
 *
 * By default only provider caches are removed, so that a record corrected at
 * the provider can be downloaded again. `--erase` removes the person from
 * PostgreSQL and every data folder.
 *
 * Usage:
 *   npx tsx scripts/purge.ts ID1,ID2,... [--erase] [--dry-run]
 */

import { blue, yellow } from './utils/colors.ts';
import { postgresService } from '../server/src/db/postgres.service.ts';
import { purge } from '../server/src/lib/purge.ts';

async function main(): Promise<void> {
  const args = process.argv.slice(2);
  const flags = args.filter((arg) => arg.startsWith('-'));
  const values = args.filter((arg) => !arg.startsWith('-'));
  // A mistyped --dry-run must never fall through to a real deletion.
  if (values.length !== 1 || flags.some((flag) => flag !== '--erase' && flag !== '--dry-run')) {
    throw new Error('Usage: npx tsx scripts/purge.ts ID1,ID2,... [--erase] [--dry-run]');
  }
  const erase = flags.includes('--erase');
  const dryRun = flags.includes('--dry-run');

  if (dryRun) console.log(yellow('[DRY RUN] Nothing will be changed'));

  const result = await purge({ ids: values[0].split(','), erase, dryRun });

  if (result.databaseSkipped) {
    console.log(yellow('DATABASE_URL is not set: PostgreSQL was not touched. Set it if the app uses a database.'));
  }
  if (erase) console.log(`Matched IDs: ${result.ids.join(', ')}`);
  for (const file of result.files) {
    console.log(`${dryRun ? 'would purge' : 'purged'} ${blue(file)}`);
  }
  for (const [table, count] of Object.entries(result.rows)) {
    console.log(`${dryRun ? 'would affect' : 'affected'} ${count} row(s) in ${blue(table)}`);
  }
  console.log(`${result.files.length} file(s), ${result.photos} stored photo(s)${dryRun ? ' matched' : ''}`);

  if (!dryRun && result.files.some((file) => /^db-.*\.json$|\.tsv$/.test(file))) {
    console.log(yellow('A tree file was removed. Run: npx tsx scripts/rebuild.ts DB_ID'));
  }
}

void main()
  .catch((error) => {
    console.error(error instanceof Error ? error.message : 'Purge failed.');
    process.exitCode = 1;
  })
  .finally(() => postgresService.closeDb());
