import type { BrowserContext, Page } from 'playwright';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ancestryUploadService } from '../../../server/src/services/ancestry-upload.service.ts';
import { augmentationService } from '../../../server/src/services/augmentation.service.ts';
import { browserService } from '../../../server/src/services/browser.service.ts';
import { idMappingService } from '../../../server/src/services/id-mapping.service.ts';
import {
  linkAncestry,
  scrapeAncestryPhoto,
  scrapeLinkedIn,
} from '../../../server/src/services/platform-linking.service.ts';

afterEach(() => {
  vi.restoreAllMocks();
});

describe('browserService.createPage', () => {
  it('closes the newly created page and rethrows when page.goto rejects', async () => {
    const gotoError = new Error('net::ERR_NAME_NOT_RESOLVED');
    const page = {
      goto: vi.fn().mockRejectedValue(gotoError),
      close: vi.fn().mockResolvedValue(undefined),
    } as unknown as Page;
    const context = {
      newPage: vi.fn().mockResolvedValue(page),
    } as unknown as BrowserContext;

    vi.spyOn(browserService, 'getOrCreateContext').mockResolvedValue(context);

    await expect(browserService.createPage('https://example.com')).rejects.toThrow(gotoError);
    expect(page.close).toHaveBeenCalledTimes(1);
  });

  it('still rethrows the original goto error if page.close rejects', async () => {
    const gotoError = new Error('Navigation timeout');
    const page = {
      goto: vi.fn().mockRejectedValue(gotoError),
      close: vi.fn().mockRejectedValue(new Error('Target closed')),
    } as unknown as Page;
    const context = {
      newPage: vi.fn().mockResolvedValue(page),
    } as unknown as BrowserContext;

    vi.spyOn(browserService, 'getOrCreateContext').mockResolvedValue(context);

    await expect(browserService.createPage('https://example.com')).rejects.toThrow(gotoError);
    expect(page.close).toHaveBeenCalledTimes(1);
  });
});

describe('ancestryUploadService.uploadToAncestry tab cleanup', () => {
  const comparison = {
    personId: 'person-1',
    ancestryId: '34',
    ancestryUrl: 'https://www.ancestry.com/family-tree/person/tree/12/person/34/facts',
    localData: { name: 'Example Person' },
    ancestryData: { name: 'Old Name' },
    differences: [],
    missingOnAncestry: ['name'],
    hasLocalPhoto: false,
    hasAncestryPhoto: false,
  };

  it('closes the opened tab when an intermediate Playwright call throws', async () => {
    const waitError = new Error('Target page, context or browser has been closed');
    const page = {
      waitForTimeout: vi.fn().mockRejectedValue(waitError),
      close: vi.fn().mockResolvedValue(undefined),
    } as unknown as Page;

    vi.spyOn(idMappingService, 'resolveId').mockResolvedValue('person-1');
    vi.spyOn(augmentationService, 'getAugmentation').mockReturnValue({
      personId: 'person-1',
      platforms: [{ platform: 'ancestry', url: comparison.ancestryUrl, externalId: '34', linkedAt: '2024-01-01T00:00:00.000Z' }],
      photos: [],
      descriptions: [],
      updatedAt: '2024-01-01T00:00:00.000Z',
    });
    vi.spyOn(ancestryUploadService, 'compareForUpload').mockResolvedValue(comparison);
    vi.spyOn(browserService, 'isConnected').mockReturnValue(true);
    vi.spyOn(browserService, 'createPage').mockResolvedValue(page);

    await expect(ancestryUploadService.uploadToAncestry('db', 'person-1', ['name'])).rejects.toThrow(waitError);
    expect(page.close).toHaveBeenCalledTimes(1);
  });

  it('closes the opened tab exactly once when not logged in', async () => {
    const page = {
      waitForTimeout: vi.fn().mockResolvedValue(undefined),
      close: vi.fn().mockResolvedValue(undefined),
    } as unknown as Page;

    vi.spyOn(idMappingService, 'resolveId').mockResolvedValue('person-1');
    vi.spyOn(augmentationService, 'getAugmentation').mockReturnValue({
      personId: 'person-1',
      platforms: [{ platform: 'ancestry', url: comparison.ancestryUrl, externalId: '34', linkedAt: '2024-01-01T00:00:00.000Z' }],
      photos: [],
      descriptions: [],
      updatedAt: '2024-01-01T00:00:00.000Z',
    });
    vi.spyOn(ancestryUploadService, 'compareForUpload').mockResolvedValue(comparison);
    vi.spyOn(browserService, 'isConnected').mockReturnValue(true);
    vi.spyOn(browserService, 'createPage').mockResolvedValue(page);
    vi.spyOn(ancestryUploadService, 'handleLoginIfNeeded').mockResolvedValue(false);

    const result = await ancestryUploadService.uploadToAncestry('db', 'person-1', ['name']);
    expect(result.success).toBe(false);
    expect(page.close).toHaveBeenCalledTimes(1);
  });
});

describe('platform-linking tab cleanup', () => {
  it('closes the opened tab in scrapeAncestryPhoto when waitForTimeout throws', async () => {
    const err = new Error('Tab crashed');
    const page = {
      waitForTimeout: vi.fn().mockRejectedValue(err),
      close: vi.fn().mockResolvedValue(undefined),
    } as unknown as Page;

    vi.spyOn(browserService, 'verifyAndReconnect').mockResolvedValue(true);
    vi.spyOn(browserService, 'createPage').mockResolvedValue(page);

    await expect(
      scrapeAncestryPhoto('https://www.ancestry.com/family-tree/person/tree/12/person/34/facts')
    ).rejects.toThrow(err);
    expect(page.close).toHaveBeenCalledTimes(1);
  });

  it('closes the opened tab in scrapeLinkedIn when waitForTimeout throws', async () => {
    const err = new Error('Tab crashed');
    const page = {
      waitForTimeout: vi.fn().mockRejectedValue(err),
      close: vi.fn().mockResolvedValue(undefined),
    } as unknown as Page;

    vi.spyOn(browserService, 'verifyAndReconnect').mockResolvedValue(true);
    vi.spyOn(browserService, 'createPage').mockResolvedValue(page);

    await expect(scrapeLinkedIn('https://www.linkedin.com/in/example-person')).rejects.toThrow(err);
    expect(page.close).toHaveBeenCalledTimes(1);
  });

  it('closes the opened tab in linkAncestry when waitForTimeout throws', async () => {
    const err = new Error('Tab crashed');
    const page = {
      waitForTimeout: vi.fn().mockRejectedValue(err),
      close: vi.fn().mockResolvedValue(undefined),
    } as unknown as Page;

    vi.spyOn(browserService, 'verifyAndReconnect').mockResolvedValue(true);
    vi.spyOn(browserService, 'createPage').mockResolvedValue(page);

    await expect(
      linkAncestry('person-1', 'https://www.ancestry.com/family-tree/person/tree/12/person/34/facts')
    ).rejects.toThrow(err);
    expect(page.close).toHaveBeenCalledTimes(1);
  });
});
