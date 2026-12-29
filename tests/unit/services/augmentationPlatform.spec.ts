import { mkdtemp, readFile, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createPostgresService } from '../../../server/src/db/postgres.service.ts';
import { createAugmentationService } from '../../../server/src/services/augmentation.service.ts';

describe('augmentation platform links', () => {
  let directory: string;
  let augmentation: ReturnType<typeof createAugmentationService>;

  beforeEach(async () => {
    directory = await mkdtemp(path.join(os.tmpdir(), 'sparsetree-platform-'));
    augmentation = createAugmentationService(createPostgresService(), directory, async () => false);
  });

  afterEach(async () => rm(directory, { recursive: true, force: true }));

  it('updates the link date and keeps saved metadata when a scrape omits it', async () => {
    await augmentation.addPlatform('PERSON-1', 'wikitree', 'https://www.wikitree.com/wiki/Smith-42', 'Smith-42', {
      photoUrl: 'https://www.wikitree.com/portrait.jpg',
      description: 'Saved biography',
    });
    await augmentation.updateAugmentation('PERSON-1', data => {
      data.platforms[0].linkedAt = '2000-01-01T00:00:00.000Z';
    });

    await augmentation.addPlatform('PERSON-1', 'wikitree', 'https://www.wikitree.com/wiki/Smith-42', 'Smith-42', {
      description: '',
    });

    const saved = JSON.parse(await readFile(path.join(directory, 'PERSON-1.json'), 'utf8'));
    expect(saved.platforms).toEqual([expect.objectContaining({
      url: 'https://www.wikitree.com/wiki/Smith-42',
      linkedAt: expect.not.stringMatching(/^2000-/),
      photoUrl: 'https://www.wikitree.com/portrait.jpg',
    })]);
    expect(saved.descriptions).toEqual([expect.objectContaining({ source: 'wikitree', text: 'Saved biography' })]);
  });
});
