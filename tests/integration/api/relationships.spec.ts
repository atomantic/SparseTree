import request from 'supertest';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createApp } from '../../../server/src/app.ts';
import { createPersonRoutes } from '../../../server/src/routes/person.routes.ts';

const personId = '01ARZ3NDEKTSV4RRFFQ69G5FAV';
const isPostgresEnabled = vi.fn().mockResolvedValue(true);
const resolveDbId = vi.fn().mockResolvedValue('test-db');
const resolveId = vi.fn().mockResolvedValue(personId);
const queryOne = vi.fn().mockResolvedValue({ person_id: personId });
const transaction = vi.fn();
const app = createApp({
  env: {},
  routers: {
    persons: createPersonRoutes({
      databaseService: { isPostgresEnabled, resolveDbId } as never,
      idMappingService: { resolveId } as never,
      postgresService: { queryOne, transaction } as never,
    }),
  },
});

afterEach(() => vi.clearAllMocks());

describe('POST /api/persons/:dbId/:personId/link-relationship', () => {
  const url = `/api/persons/test-db/${personId}/link-relationship`;

  it.each([
    { relationshipType: 'cousin', targetId: '01ARZ3NDEKTSV4RRFFQ69G5FAW' },
    { relationshipType: 'spouse' },
    { relationshipType: 'spouse', newPerson: { name: '   ' } },
  ])('rejects invalid relationship input %j before checking the database', async input => {
    const response = await request(app).post(url).send(input).expect(400);

    expect(response.body.success).toBe(false);
    expect(isPostgresEnabled).not.toHaveBeenCalled();
    expect(queryOne).not.toHaveBeenCalled();
    expect(transaction).not.toHaveBeenCalled();
  });

  it('rejects an invalid target ID before starting a write', async () => {
    const response = await request(app).post(url)
      .send({ relationshipType: 'spouse', targetId: 'not-a-canonical-id' }).expect(400);

    expect(response.body).toEqual({ success: false, error: 'Invalid targetId format' });
    expect(transaction).not.toHaveBeenCalled();
  });
});
