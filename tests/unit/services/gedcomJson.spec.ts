import { mkdir, readFile, rm } from 'node:fs/promises';
import path from 'node:path';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { postgresWriter } from '../../../server/src/lib/postgres-writer.js';
import { databaseService } from '../../../server/src/services/database.service.js';
import { gedcomService } from '../../../server/src/services/gedcom.service.js';

const fixture = vi.hoisted(() => ({ directory: '' }));

vi.mock('../../../server/src/utils/paths.js', async () => {
  const path = await import('node:path');
  const os = await import('node:os');
  const { randomUUID } = await import('node:crypto');
  fixture.directory = path.join(os.tmpdir(), `sparsetree-gedcom-json-${randomUUID()}`);
  const actual = await vi.importActual<typeof import('../../../server/src/utils/paths.js')>('../../../server/src/utils/paths.js');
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
