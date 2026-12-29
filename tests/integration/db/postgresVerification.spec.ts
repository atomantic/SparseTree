import { execFile } from 'node:child_process';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { createServerApp, jsonBody } from '../../../server/src/lib/http.ts';
import { Pool } from 'pg';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createPostgresService } from '../../../server/src/db/postgres.service.ts';
import { createVerificationRouter } from '../../../server/src/routes/verification.routes.ts';
import { createFamilySearchResponse } from '../../utils/fixtures.ts';

const connectionString = process.env.SPARSETREE_TEST_DATABASE_URL;
const describePostgres = connectionString ? describe : describe.skip;
const person = (personId: string) => ({ subjectType: 'person', personId });
const edge = (personId: string, parentId: string) => ({ subjectType: 'parent_edge', personId, parentId });

function createApp(store: ReturnType<typeof createPostgresService>) {
  return createServerApp().use(jsonBody()).use('/api/verify', createVerificationRouter(store));
}

it('explains that verification requires PostgreSQL when it is unconfigured', async () => {
  const store = { ...createPostgresService(), isConfigured: () => false };
  const result = await request(createApp(store)).get('/api/verify/root/next').expect(503);
  expect(result.body.error).toContain('requires PostgreSQL');
});

describePostgres('PostgreSQL guided verification', () => {
  const schema = `sparsetree_verify_${process.pid}_${Date.now()}`;
  let admin: Pool;
  let store: ReturnType<typeof createPostgresService>;
  let api: ReturnType<typeof request>;

  beforeAll(async () => {
    admin = new Pool({ connectionString });
    await admin.query(`CREATE SCHEMA "${schema}"`);
    store = createPostgresService({ pool: new Pool({ connectionString, options: `-c search_path=${schema}` }) });
    await store.initDb();
    api = request(createApp(store));
  });

  beforeEach(async () => {
    await store.run('TRUNCATE person, database_info, audit_run CASCADE');
  });

  afterAll(async () => {
    if (store) await store.closeDb();
    if (admin) {
      await admin.query(`DROP SCHEMA IF EXISTS "${schema}" CASCADE`);
      await admin.end();
    }
  });

  async function seedTree() {
    await store.run(`
      INSERT INTO person (person_id, display_name) VALUES
        ('root', 'Root'), ('father', 'Father'), ('mother', 'Mother'),
        ('ancestor', 'Shared Ancestor'), ('outsider', 'Other tree');
      INSERT INTO database_info (db_id, root_id) VALUES ('db', 'root'), ('other', 'outsider');
      INSERT INTO database_membership (db_id, person_id)
        SELECT 'db', person_id FROM person WHERE person_id <> 'outsider';
      INSERT INTO parent_edge (child_id, parent_id, parent_role) VALUES
        ('root', 'father', 'father'), ('root', 'mother', 'mother'),
        ('father', 'ancestor', 'father'), ('mother', 'ancestor', 'father'),
        ('ancestor', 'root', 'parent'), ('root', 'outsider', 'parent');
      INSERT INTO vital_event (person_id, event_type, date_original, place)
        VALUES ('root', 'birth', '1900', 'Portland');
      INSERT INTO audit_run (run_id, db_id, root_person_id, config) VALUES
        ('run', 'db', 'root', '{}'), ('other-run', 'other', 'outsider', '{}');
      INSERT INTO audit_issue (issue_id, run_id, person_id, issue_type, severity, description, status) VALUES
        ('open', 'run', 'root', 'missing_gender', 'info', 'Missing gender', 'open'),
        ('closed', 'run', 'root', 'missing_gender', 'info', 'Resolved', 'accepted'),
        ('foreign', 'other-run', 'root', 'missing_gender', 'info', 'Other database', 'open'),
        ('parent-issue', 'run', 'father', 'impossible_date', 'error', 'Review date', 'open');
    `);
  }

  const next = async (dbId = 'db', after?: string) => {
    const response = await api.get(`/api/verify/${dbId}/next`).query(after ? { after } : {}).expect(200);
    return response.body.data;
  };

  it('walks people and links in breadth-first order through a cycle and pedigree collapse', async () => {
    await seedTree();
    const expected = [
      [0, person('root')], [0, edge('root', 'father')], [0, edge('root', 'mother')],
      [1, person('father')], [1, edge('father', 'ancestor')],
      [1, person('mother')], [1, edge('mother', 'ancestor')],
      [2, person('ancestor')], [2, edge('ancestor', 'root')],
    ] as const;
    const root = await next('root');
    expect(root.person.birth).toMatchObject({ date: '1900', place: 'Portland' });
    expect(root.relatives).toContainEqual({ id: 'father', name: 'Father', relationship: 'parent' });
    expect(root.relatives).not.toContainEqual(expect.objectContaining({ id: 'outsider' }));
    const overview = await api.get('/api/verify/db/next').query({ progress: true }).expect(200);
    expect(overview.body.data).toMatchObject({
      item: { subject: person('root') },
      progress: [{ generation: 0, decided: 0, total: 3 }, { generation: 1, decided: 0, total: 4 }, { generation: 2, decided: 0, total: 2 }],
    });
    expect(root.issues.map((issue: { issueId: string }) => issue.issueId)).toEqual(['open']);
    const link = await next('db', root.cursor);
    expect(link.parent.name).toBe('Father');
    expect(link.issues.map((issue: { issueId: string }) => issue.issueId).sort()).toEqual(['open', 'parent-issue']);
    expect((await next()).subject).toEqual(person('root'));

    for (const [generation, subject] of expected) {
      expect(await next()).toMatchObject({ generation, subject });
      await api.put('/api/verify/db/decisions').send({ ...subject, decision: 'confirmed' }).expect(200);
    }
    expect(await next()).toBeNull();
    const progress = await api.get('/api/verify/db/progress').expect(200);
    expect(progress.body.data).toEqual([
      { generation: 0, decided: 3, total: 3 },
      { generation: 1, decided: 4, total: 4 },
      { generation: 2, decided: 2, total: 2 },
    ]);
  });

  it('upserts and clears a decision, rejects invalid subjects and preserves the relationship', async () => {
    await seedTree();
    const endpoint = '/api/verify/db/decisions';
    const subject = edge('root', 'father');
    await api.put(endpoint).send({ ...person('root'), parentId: 'father', decision: 'rejected' }).expect(400);
    await api.put(endpoint).send({ ...edge('root', 'outsider'), decision: 'rejected' }).expect(404);
    await api.put(endpoint).send({ ...subject, decision: 'confirmed', note: 'Original' }).expect(200);
    await api.put(endpoint).send({ ...subject, decision: 'rejected', note: ' Update ' }).expect(200);
    expect(await store.queryAll('SELECT decision, note FROM review_decision')).toEqual([
      { decision: 'rejected', note: 'Update' },
    ]);
    expect(await store.queryOne("SELECT id FROM parent_edge WHERE child_id = 'root' AND parent_id = 'father'")).toBeDefined();
    await api.delete(endpoint).send(subject).expect(200);
    await api.delete(endpoint).send(subject).expect(200);
    expect(await store.queryAll('SELECT * FROM review_decision')).toEqual([]);
  });

  it('lists scoped decisions and notes newest first, including a link removed from the tree', async () => {
    await seedTree();
    const endpoint = '/api/verify/db/decisions';
    await api.put(endpoint).send({ ...person('root'), decision: 'needs_research', note: 'Find baptism' }).expect(200);
    await api.put(endpoint).send({ ...edge('root', 'father'), decision: 'rejected', note: 'Conflicting records' }).expect(200);
    await api.put(endpoint).send({ ...edge('root', 'mother'), decision: 'rejected' }).expect(200);
    await api.put('/api/verify/other/decisions').send({ ...person('outsider'), decision: 'rejected' }).expect(200);
    await store.run(`
      UPDATE review_decision SET decided_at = '2026-01-01T12:00:00Z' WHERE parent_id = 'father';
      UPDATE review_decision SET decided_at = '2026-01-02T12:00:00Z' WHERE parent_id = 'mother';
      DELETE FROM parent_edge WHERE child_id = 'root' AND parent_id = 'father';
      DELETE FROM database_membership WHERE db_id = 'db' AND person_id = 'father';
    `);

    await api.get(endpoint).expect(400);
    await api.get(endpoint).query({ decision: 'invalid' }).expect(400);
    const rejected = await api.get('/api/verify/root/decisions').query({ decision: 'rejected' }).expect(200);
    expect(rejected.body.data).toMatchObject([
      {
        decisionId: expect.any(String), subject: edge('root', 'mother'), personName: 'Root', parentName: 'Mother',
        decision: 'rejected', note: null, decidedAt: '2026-01-02T12:00:00.000Z',
      },
      {
        decisionId: expect.any(String), subject: edge('root', 'father'), personName: 'Root', parentName: 'Father',
        decision: 'rejected', note: 'Conflicting records', decidedAt: '2026-01-01T12:00:00.000Z',
      },
    ]);
    const research = await api.get(endpoint).query({ decision: 'needs_research' }).expect(200);
    expect(research.body.data).toMatchObject([
      { subject: person('root'), personName: 'Root', parentName: null, decision: 'needs_research', note: 'Find baptism' },
    ]);
    expect((await next()).subject).toEqual(person('mother'));
    await api.delete(endpoint).send(rejected.body.data[0].subject).expect(200);
    expect((await next()).subject).toEqual(edge('root', 'mother'));
    await api.delete(endpoint).send(research.body.data[0].subject).expect(200);
    expect((await next()).subject).toEqual(person('root'));
    const cleared = await api.get(endpoint).query({ decision: 'needs_research' }).expect(200);
    expect(cleared.body.data).toEqual([]);
  });

  it('keeps a decision when the rebuild CLI removes and restores a parent edge', async () => {
    const dataDir = await mkdtemp(join(tmpdir(), 'sparsetree-verification-'));
    const personDir = join(dataDir, 'data', 'provider-cache', 'familysearch');
    const project = new URL('../../../', import.meta.url);
    const rebuildUrl = new URL(connectionString!);
    rebuildUrl.searchParams.set('options', `-c search_path=${schema}`);
    const rebuild = async (parents: string[]) => {
      await writeFile(join(personDir, 'ROOT-001.json'), JSON.stringify(createFamilySearchResponse({ id: 'ROOT-001', parents })));
      await promisify(execFile)(process.execPath, [
        fileURLToPath(new URL('scripts/rebuild.ts', project)), 'ROOT-001',
      ], { cwd: dataDir, env: { ...process.env, DATABASE_URL: rebuildUrl.href } });
    };
    try {
      await mkdir(personDir, { recursive: true });
      await writeFile(join(personDir, 'FATH-001.json'), JSON.stringify(createFamilySearchResponse({ id: 'FATH-001', parents: [] })));
      await writeFile(join(personDir, 'MOTH-001.json'), JSON.stringify(createFamilySearchResponse({ id: 'MOTH-001', parents: ['FATH-001'] })));
      await rebuild(['FATH-001', 'MOTH-001']);
      const root = await next('ROOT-001');
      const link = await next('ROOT-001', root.cursor);
      const rootFatherEdge = () => store.queryOne(
        'SELECT id FROM parent_edge WHERE child_id = @child AND parent_id = @parent',
        { child: root.subject.personId, parent: link.subject.parentId },
      );
      const edgeId = await rootFatherEdge();
      expect(edgeId).toBeDefined();
      await api.put('/api/verify/ROOT-001/decisions').send({ ...root.subject, decision: 'confirmed' }).expect(200);
      await api.put('/api/verify/ROOT-001/decisions').send({ ...link.subject, decision: 'needs_research', note: 'Find record' }).expect(200);

      // The father stays in the rebuilt tree through the mother's branch.
      await rebuild(['', 'MOTH-001']);
      expect(await rootFatherEdge()).toBeUndefined();
      const remainingLink = (await next('ROOT-001')).subject;
      expect(remainingLink.subjectType).toBe('parent_edge');
      expect(remainingLink.parentId).not.toBe(link.subject.parentId);

      await rebuild(['FATH-001', 'MOTH-001']);
      const restored = await rootFatherEdge();
      expect(restored).toBeDefined();
      expect(restored).not.toEqual(edgeId);

      // A root-only re-index removes the parent from membership, while the
      // canonical person and its decision persist for future re-indexes.
      await rebuild([]);
      expect(await next('ROOT-001')).toBeNull();
      await rebuild(['FATH-001', 'MOTH-001']);
      expect((await next('ROOT-001')).subject).toEqual(remainingLink);
      const progress = await api.get('/api/verify/ROOT-001/progress').expect(200);
      expect(progress.body.data).toEqual([
        { generation: 0, decided: 2, total: 3 }, { generation: 1, decided: 0, total: 3 },
      ]);
      expect(await store.queryOne("SELECT note FROM review_decision WHERE subject_type = 'parent_edge'")).toEqual({ note: 'Find record' });
    } finally {
      await rm(dataDir, { recursive: true, force: true });
    }
  }, 20000);
});
