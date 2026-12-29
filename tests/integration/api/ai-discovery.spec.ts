import request from 'supertest';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createApp } from '../../../server/src/app.ts';
import { createAiDiscoveryRouter } from '../../../server/src/routes/ai-discovery.routes.ts';

const quickDiscovery = vi.fn();
const setDbFavorite = vi.fn();
const app = createApp({
  env: {},
  routers: {
    aiDiscovery: createAiDiscoveryRouter({
      aiDiscoveryService: { quickDiscovery } as never,
      favoritesService: { setDbFavorite } as never,
    }),
  },
});

afterEach(() => vi.resetAllMocks());

describe('AI discovery routes', () => {
  const baseUrl = '/api/ai-discovery/test-db';
  const candidate = { personId: 'person-1', whyInteresting: 'Ancestor' };
  const otherCandidate = { personId: 'person-2', whyInteresting: 'Another ancestor', suggestedTags: ['history'] };

  it.each([{ personId: candidate.personId }, { whyInteresting: candidate.whyInteresting }])(
    'rejects a candidate with missing fields %j',
    async input => {
      const response = await request(app).post(`${baseUrl}/apply`).send(input).expect(400);

      expect(response.body).toEqual({ success: false, error: 'personId and whyInteresting are required' });
      expect(setDbFavorite).not.toHaveBeenCalled();
    },
  );

  it.each([
    { input: { tags: ['history'] }, tags: ['history'] },
    { input: {}, tags: [] },
  ])('forwards an applied candidate with tags $tags', async ({ input, tags }) => {
    const response = await request(app).post(`${baseUrl}/apply`).send({ ...candidate, ...input }).expect(200);

    expect(setDbFavorite).toHaveBeenCalledExactlyOnceWith('test-db', candidate.personId, candidate.whyInteresting, tags);
    expect(response.body).toEqual({ success: true, data: { applied: true } });
  });

  it.each([{}, { candidates: 'not-an-array' }])('rejects a batch without a candidates array %j', async input => {
    const response = await request(app).post(`${baseUrl}/apply-batch`).send(input).expect(400);

    expect(response.body).toEqual({ success: false, error: 'candidates array is required' });
    expect(setDbFavorite).not.toHaveBeenCalled();
  });

  it('forwards only valid candidates and reports the number applied', async () => {
    const response = await request(app).post(`${baseUrl}/apply-batch`).send({
      candidates: [
        candidate, { personId: 'no-reason' }, { whyInteresting: 'No person' }, otherCandidate,
        null, 'malformed', { personId: 'bad-reason', whyInteresting: 42 },
      ],
    }).expect(200);

    expect(setDbFavorite.mock.calls).toEqual([
      ['test-db', candidate.personId, candidate.whyInteresting, []],
      ['test-db', otherCandidate.personId, otherCandidate.whyInteresting, otherCandidate.suggestedTags],
    ]);
    expect(response.body).toEqual({ success: true, data: { applied: 2 } });
  });

  it('reports zero applies for an empty batch', async () => {
    const response = await request(app).post(`${baseUrl}/apply-batch`).send({ candidates: [] }).expect(200);

    expect(setDbFavorite).not.toHaveBeenCalled();
    expect(response.body).toEqual({ success: true, data: { applied: 0 } });
  });

  it('accepts 1000 candidates and rejects 1001 before applying any', async () => {
    const accepted = await request(app).post(`${baseUrl}/apply-batch`)
      .send({ candidates: Array.from({ length: 1000 }, () => candidate) }).expect(200);
    expect(accepted.body.data.applied).toBe(1000);
    expect(setDbFavorite).toHaveBeenCalledTimes(1000);

    setDbFavorite.mockClear();
    const rejected = await request(app).post(`${baseUrl}/apply-batch`)
      .send({ candidates: Array.from({ length: 1001 }, () => candidate) }).expect(400);
    expect(rejected.body).toEqual({ success: false, error: 'Maximum 1000 candidates per batch' });
    expect(setDbFavorite).not.toHaveBeenCalled();
  });

  it('returns a failure response when quick discovery rejects', async () => {
    quickDiscovery.mockRejectedValue(new Error('Discovery provider failed'));

    const response = await request(app).post(`${baseUrl}/quick`).send({}).expect(500);

    expect(response.body).toEqual({ success: false, error: 'Discovery provider failed' });
  });
});
