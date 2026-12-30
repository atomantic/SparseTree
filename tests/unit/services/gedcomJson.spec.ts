import { mkdir, readFile, rm } from 'node:fs/promises';
import path from 'node:path';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { createApp } from '../../../server/src/app.ts';
import { postgresWriter } from '../../../server/src/lib/postgres-writer.ts';
import { databaseService } from '../../../server/src/services/database.service.ts';
import { gedcomService } from '../../../server/src/services/gedcom.service.ts';

const fixture = vi.hoisted(() => ({ directory: '' }));

vi.mock('../../../server/src/utils/paths.ts', async () => {
  const path = await import('node:path');
  const os = await import('node:os');
  const { randomUUID } = await import('node:crypto');
  fixture.directory = path.join(os.tmpdir(), `sparsetree-gedcom-json-${randomUUID()}`);
  const actual = await vi.importActual<typeof import('../../../server/src/utils/paths.ts')>('../../../server/src/utils/paths.ts');
  return { ...actual, DATA_DIR: fixture.directory };
});

const gedcom = `0 HEAD
1 GEDC
2 VERS 5.5.1
2 FORM LINEAGE-LINKED
1 CHAR UTF-8
0 @I2@ INDI
1 NAME Ada /Json/
1 SEX F
1 FAMC @F1@
0 @I1@ INDI
1 NAME Ben /Json/
1 SEX M
1 FAMS @F1@
0 @F1@ FAM
1 HUSB @I1@
1 CHIL @I2@
0 TRLR
`;

describe('GEDCOM JSON-only import and export', () => {
  beforeAll(async () => {
    await mkdir(fixture.directory, { recursive: true });
  });

  beforeEach(() => {
    vi.restoreAllMocks();
    vi.spyOn(postgresWriter, 'isConfigured').mockReturnValue(false);
  });

  afterAll(async () => {
    if (fixture.directory) await rm(fixture.directory, { recursive: true, force: true });
  });

  it('imports and exports from JSON when PostgreSQL is not configured', async () => {
    const rebuild = vi.spyOn(postgresWriter, 'rebuildDatabase');

    const imported = await gedcomService.importGedcom(gedcom, 'Json Only');

    expect(imported).toMatchObject({ dbId: 'json-only', personCount: 2, rootId: '2' });
    expect(rebuild).not.toHaveBeenCalled();
    const saved = JSON.parse(await readFile(path.join(fixture.directory, 'db-json-only.json'), 'utf8'));
    expect(saved['2'].name).toContain('Ada');
    expect(saved['2'].parents[0]).toBe('1');

    saved['2'].name = 'Edited Ada';
    vi.spyOn(databaseService, 'getDatabase').mockResolvedValue(saved);
    const exported = await gedcomService.exportToGedcom('01ARZ3NDEKTSV4RRFFQ69G5FAV');

    expect(exported).toContain('0 HEAD');
    expect(exported).toContain('0 TRLR');
    expect(exported).toContain('INDI');
    expect(exported).toContain('Edited /Ada/');
    expect(databaseService.getDatabase).toHaveBeenCalledWith('01ARZ3NDEKTSV4RRFFQ69G5FAV');
  });

  it('serves imported sources from JSON, once after a replacing import', async () => {
    const app = createApp({ env: { HOST: 'localhost' } });
    const content = gedcom
      .replace('1 SEX F\n', '1 SEX F\n1 SOUR Family Bible\n2 PAGE Entry 4\n1 BIRT\n2 DATE 1800\n2 SOUR @S1@\n3 PAGE 12\n')
      .replace('0 TRLR', '0 @S1@ SOUR\n1 TITL Parish Register\n0 TRLR');
    const importTree = () => request(app).post('/api/gedcom/import')
      .send({ dbName: 'Sourced Tree', content, replace: true }).expect(200);

    await importTree();
    await importTree();

    const response = await request(app).get('/api/persons/sourced-tree/2/family').expect(200);
    expect(response.body.data.person.sources).toEqual([
      { title: 'Family Bible', page: 'Entry 4' },
      { fact: 'birth', title: 'Parish Register', page: '12' },
    ]);
    const parent = await request(app).get('/api/persons/sourced-tree/1/family').expect(200);
    expect(parent.body.data.person).not.toHaveProperty('sources');
  });

  it('rejects an existing JSON tree by normalized ID unless replacement is explicitly true', async () => {
    const app = createApp({ env: { HOST: 'localhost' } });
    const importTree = (body: object) => request(app).post('/api/gedcom/import').send(body);
    const jsonPath = path.join(fixture.directory, 'db-family-tree.json');
    const replacement = gedcom.replace('Ada', 'Anya');

    await importTree({ dbName: 'Family Tree', content: gedcom }).expect(200);
    const original = await readFile(jsonPath, 'utf8');

    await importTree({ dbName: 'family-tree', content: replacement }).expect(409, {
      success: false, error: 'A tree named "family-tree" already exists.',
    });
    await importTree({ dbName: 'family-tree', content: replacement, replace: 'true' }).expect(409);
    expect(await readFile(jsonPath, 'utf8')).toBe(original);

    await importTree({ dbName: 'family-tree', content: replacement, replace: true }).expect(200);
    expect(JSON.parse(await readFile(jsonPath, 'utf8'))['2'].name).toContain('Anya');
  });

  it('writes two JSON trees that reuse the same xref', async () => {
    const shared = `0 HEAD
1 CHAR UTF-8
0 @I1@ INDI
1 NAME PLACEHOLDER /Person/
0 TRLR
`;
    await gedcomService.importGedcom(shared.replace('PLACEHOLDER', 'Ann'), 'File A');
    await gedcomService.importGedcom(shared.replace('PLACEHOLDER', 'Bea'), 'File B');
    const ann = JSON.parse(await readFile(path.join(fixture.directory, 'db-file-a.json'), 'utf8'));
    const bea = JSON.parse(await readFile(path.join(fixture.directory, 'db-file-b.json'), 'utf8'));
    expect(ann['1'].name).toContain('Ann');
    expect(bea['1'].name).toContain('Bea');
  });
});
