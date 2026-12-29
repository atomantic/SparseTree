import { rm } from 'node:fs/promises';
import { join } from 'node:path';
import { Pool } from 'pg';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { postgresService } from '../../../server/src/db/postgres.service.ts';
import { createPostgresWriter } from '../../../server/src/lib/postgres-writer.ts';
import { ancestryUploadService } from '../../../server/src/services/ancestry-upload.service.ts';
import { familySearchUploadService } from '../../../server/src/services/familysearch-upload.service.ts';
import { localOverrideService } from '../../../server/src/services/local-override.service.ts';
import { DATA_DIR } from '../../../server/src/utils/paths.ts';
import { saveProviderCache } from '../../../server/src/utils/providerCache.ts';

const { connectionString, schema } = vi.hoisted(() => ({
  connectionString: process.env.SPARSETREE_TEST_DATABASE_URL,
  schema: `sparsetree_upload_comparison_${process.pid}_${Date.now()}`,
}));

vi.mock(import('../../../server/src/db/postgres.service.ts'), async importOriginal => {
  const actual = await importOriginal();
  if (!connectionString) return actual;
  const { Pool } = await import('pg');
  return {
    ...actual,
    postgresService: actual.createPostgresService({
      pool: new Pool({ connectionString, options: `-c search_path=${schema}` }),
    }),
  };
});

vi.mock(import('../../../server/src/utils/paths.ts'), async importOriginal => {
  const actual = await importOriginal();
  const { randomUUID } = await import('node:crypto');
  const { tmpdir } = await import('node:os');
  const dataDir = join(tmpdir(), `sparsetree-upload-comparison-${randomUUID()}`);
  return {
    ...actual,
    DATA_DIR: dataDir,
    AUGMENT_DIR: join(dataDir, 'augment'),
    PHOTOS_DIR: join(dataDir, 'photos'),
    PROVIDER_CACHE_DIR: join(dataDir, 'provider-cache'),
  };
});

afterAll(async () => {
  await rm(DATA_DIR, { recursive: true, force: true });
});

const describePostgres = connectionString ? describe : describe.skip;

describePostgres('PostgreSQL provider upload comparisons', () => {
  const dbId = 'test-upload-comparison-tree';
  const externalId = 'TEST-461';
  const ancestryId = '456';
  const ancestryUrl = 'https://www.ancestry.com/family-tree/person/tree/123/person/456/facts';
  const name = 'Invented Person';
  const birth = { date: '1 Jan 1901', place: 'Bath' };
  const death = { date: '2 Feb 1982', place: 'York' };
  let admin: Pool;

  beforeAll(async () => {
    admin = new Pool({ connectionString });
    await admin.query(`CREATE SCHEMA "${schema}"`);
    await postgresService.initDb();
  });

  afterAll(async () => {
    await postgresService.closeDb();
    if (admin) {
      try {
        await admin.query(`DROP SCHEMA IF EXISTS "${schema}" CASCADE`);
      } finally {
        await admin.end();
      }
    }
  });

  beforeEach(async () => {
    await postgresService.run('TRUNCATE person, local_override, database_info CASCADE');
  });

  async function seedPerson(living: boolean) {
    const { personIds } = await createPostgresWriter().rebuildDatabase({
      databaseId: dbId,
      rootExternalId: externalId,
      database: {
        [externalId]: {
          name, gender: 'unknown', living, parents: [], children: [],
          birth, death: living ? undefined : death,
        },
      },
    });
    const personId = personIds.get(externalId)!;
    await postgresService.run(
      `INSERT INTO person_augmentation (person_id, data)
       VALUES (@personId, @data::jsonb)`,
      { personId, data: JSON.stringify({ platforms: [{ platform: 'ancestry', url: ancestryUrl }] }) },
    );

    const scrapedAt = '2024-07-01T00:00:00.000Z';
    saveProviderCache({
      personId, provider: 'ancestry', externalId: ancestryId, scrapedAt, sourceUrl: ancestryUrl,
      scrapedData: {
        name, birth, death: living ? undefined : death,
        provider: 'ancestry', externalId: ancestryId, scrapedAt, sourceUrl: ancestryUrl,
      },
    });
    return personId;
  }

  function compare(personId: string) {
    return Promise.all([
      familySearchUploadService.compareForUpload(dbId, personId),
      ancestryUploadService.compareForUpload(dbId, personId),
    ]);
  }

  it('finds no differences for a matching person and exactly one after editing the birth date', async () => {
    const personId = await seedPerson(false);
    const unchanged = await compare(personId);
    for (const comparison of unchanged) {
      expect(comparison.localData).toMatchObject({
        name, birthDate: birth.date, birthPlace: birth.place, deathDate: death.date, deathPlace: death.place,
      });
      expect(comparison.differences).toEqual([]);
    }

    const editedDate = '3 Mar 1902';
    const birthId = await localOverrideService.ensureVitalEvent(personId, 'birth');
    await localOverrideService.setOverride('vital_event', String(birthId), 'birth_date', editedDate, birth.date);

    const edited = await compare(personId);
    for (const comparison of edited) {
      expect(comparison.localData.birthDate).toBe(editedDate);
      expect(comparison.differences).toEqual([
        { field: 'birthDate', label: 'Birth Date', localValue: editedDate, fsValue: birth.date, canUpload: true },
      ]);
    }
  });

  it('does not offer the Living death-date marker as an upload', async () => {
    const personId = await seedPerson(true);
    const deathId = await localOverrideService.ensureVitalEvent(personId, 'death');
    await localOverrideService.setOverride('vital_event', String(deathId), 'death_date', 'Living', null);

    const [familySearch, ancestry] = await compare(personId);
    expect(familySearch.fsData.deathDate).toBe('Living');
    expect(ancestry.ancestryData.deathDate).toBeUndefined();
    for (const comparison of [familySearch, ancestry]) {
      expect(comparison.localData.deathDate).toBe('Living');
      expect(comparison.differences).toEqual([]);
    }
  });
});
