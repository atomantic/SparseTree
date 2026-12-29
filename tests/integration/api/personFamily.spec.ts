import { createServerApp } from '../../../server/src/lib/http.ts';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it, vi, type MockInstance } from 'vitest';
import { postgresService } from '../../../server/src/db/postgres.service.ts';
import { createPersonRoutes } from '../../../server/src/routes/person.routes.ts';
import { createDatabaseService } from '../../../server/src/services/database.service.ts';
import { createJsonDatabase } from '../../../server/src/services/json-database.ts';
import { personService } from '../../../server/src/services/person.service.ts';

let fixtureDir: string;
vi.mock('../../../server/src/utils/paths.ts', async importOriginal => {
  const paths = await importOriginal<typeof import('../../../server/src/utils/paths.ts')>();
  return {
    ...paths,
    findLocalPhoto: (...[id, sources]: Parameters<typeof paths.findLocalPhoto>) =>
      paths.findLocalPhoto(id, sources, fixtureDir),
    hasLocalPhoto: (...[id, source]: Parameters<typeof paths.hasLocalPhoto>) =>
      paths.hasLocalPhoto(id, source, fixtureDir),
  };
});

describe('GET /api/persons/:dbId/:personId/family', () => {
  const app = createServerApp();
  let batch: MockInstance<ReturnType<typeof createDatabaseService>['getPersonsBatch']>;
  const store = { ...postgresService, isConfigured: () => false };
  const empty = { name: 'No Relatives', parents: [], children: [], lifespan: '' };
  const noPhotos = {
    primary: false, familysearch: false, wiki: false, ancestry: false, wikitree: false, linkedin: false,
  };

  beforeAll(() => {
    fixtureDir = mkdtempSync(join(tmpdir(), 'sparsetree-family-'));
    writeFileSync(join(fixtureDir, 'db-other.json'), JSON.stringify({
      Parent: { ...empty, name: 'Different snapshot' },
      Missing: { ...empty, name: 'Only in another tree' },
    }));
    writeFileSync(join(fixtureDir, 'db-tree.json'), JSON.stringify({
      Root: {
        ...empty, name: 'Root Person', parents: [null, 'Parent'],
        spouses: ['Spouse'], children: ['Child', 'Missing'],
      },
      Parent: { ...empty, name: 'Selected snapshot' },
      Spouse: { ...empty, name: 'Spouse Person' },
      'Legacy-Child': { ...empty, name: 'Child Person', canonicalId: 'Child' },
      Alone: empty,
    }));
    for (const file of ['Root-familysearch.png', 'Root-ancestry.jpg', 'Parent-wiki.png', 'Child.jpg']) {
      writeFileSync(join(fixtureDir, file), '');
    }

    const databaseService = createDatabaseService(store, createJsonDatabase(fixtureDir, fixtureDir));
    batch = vi.spyOn(databaseService, 'getPersonsBatch');
    app.use('/api/persons', createPersonRoutes({
      databaseService,
      personService: { ...personService, getPerson: databaseService.getPerson },
    }));
  });

  afterAll(() => {
    rmSync(fixtureDir, { recursive: true, force: true });
  });

  it('returns available relatives keyed by the relationship IDs and local photo flags', async () => {
    const { body } = await request(app).get('/api/persons/tree/Root/family').expect(200);

    expect(body.success).toBe(true);
    expect(body.data.person).toMatchObject({
      id: 'Root', parents: [null, 'Parent'], spouses: ['Spouse'], children: ['Child', 'Missing'],
    });
    expect(body.data.relatives).toEqual({
      Parent: expect.objectContaining({ id: 'Parent', name: 'Selected snapshot', hasPhoto: true }),
      Spouse: expect.objectContaining({ id: 'Spouse', name: 'Spouse Person', hasPhoto: false }),
      Child: expect.objectContaining({ id: 'Child', name: 'Child Person', hasPhoto: true }),
    });
    expect(body.data.photos).toEqual({ ...noPhotos, primary: true, familysearch: true, ancestry: true });
  });

  it('returns an empty relatives map for a person with no relatives', async () => {
    const { body } = await request(app).get('/api/persons/tree/Alone/family').expect(200);

    expect(body).toEqual({
      success: true,
      data: { person: { ...empty, id: 'Alone' }, relatives: {}, photos: noPhotos },
    });
  });

  it('keeps the person and photo flags when the relative batch fails', async () => {
    batch.mockRejectedValueOnce(new Error('Fixture batch failure'));
    const { body } = await request(app).get('/api/persons/tree/Root/family').expect(200);

    expect(body.data).toMatchObject({
      person: { id: 'Root' },
      relatives: {},
      photos: { primary: true, familysearch: true },
      relativesUnavailable: true,
    });
  });

  it('returns 404 for an unknown person', async () => {
    const { body } = await request(app).get('/api/persons/tree/Missing/family').expect(404);

    expect(body).toEqual({ success: false, error: 'Person not found' });
  });
});
