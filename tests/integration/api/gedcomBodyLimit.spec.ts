import request from 'supertest';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createApp } from '../../../server/src/app.js';
import { gedcomService } from '../../../server/src/services/gedcom.service.js';

const token = 'test-api-token';
const makeApp = (env: NodeJS.ProcessEnv = { HOST: 'localhost' }) => createApp({
  env,
  clientDist: '/nonexistent-client-dist',
  aiToolkit: { mountRoutes: () => undefined }
});

const PEOPLE = 5_000;
const FIVE_MB = 5 * 1024 * 1024;

/** A valid file of PEOPLE records, padded with notes to more than `bytes`. */
const gedcomOf = (bytes: number): string => {
  const note = 'x'.repeat(Math.ceil(bytes / PEOPLE));
  const people = Array.from({ length: PEOPLE }, (_, i) => (
    `0 @I${i}@ INDI\n1 NAME Person${i} /Test/\n1 SEX F\n1 NOTE ${note}`
  ));
  return ['0 HEAD\n1 GEDC\n2 VERS 5.5.1\n1 CHAR UTF-8', ...people, '0 TRLR'].join('\n');
};

describe('GEDCOM request size', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('validates, previews and imports a 5 MB file', async () => {
    const content = gedcomOf(FIVE_MB);
    expect(Buffer.byteLength(content)).toBeGreaterThan(FIVE_MB);
    // The import itself needs PostgreSQL; this covers the request reaching it whole.
    const importGedcom = vi.spyOn(gedcomService, 'importGedcom').mockResolvedValue({} as never);
    const app = makeApp();

    const validated = await request(app).post('/api/gedcom/validate').send({ content }).expect(200);
    expect(validated.body.data.valid).toBe(true);

    const previewed = await request(app).post('/api/gedcom/preview').send({ content }).expect(200);
    expect(previewed.body.data.individualCount).toBe(PEOPLE);

    await request(app).post('/api/gedcom/import').send({ content, dbName: 'big' }).expect(200);
    expect(importGedcom).toHaveBeenCalledWith(content, 'big');
  });

  it('keeps the 100 KB limit on other endpoints', async () => {
    const response = await request(makeApp())
      .post('/api/browser/navigate')
      .send({ url: 'x'.repeat(101 * 1024) });

    expect(response.status).toBeGreaterThanOrEqual(400);
    expect(response.body.error).toContain('too large');
  });

  it('checks access before it reads the body', async () => {
    const app = makeApp({ HOST: '0.0.0.0', SPARSETREE_API_TOKEN: token });
    // Reading this body would fail with a JSON parse error instead.
    const send = () => request(app).post('/api/gedcom/validate').set('Content-Type', 'application/json');

    await send().send('{not json').expect(401);
    const allowed = await send().set('Authorization', `Bearer ${token}`).send('{not json');
    expect(allowed.status).not.toBe(401);
  });
});
