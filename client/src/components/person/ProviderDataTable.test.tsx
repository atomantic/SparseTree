import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import type { MultiPlatformComparison } from '@fsf/shared';
import { api } from '../../services/api';
import { ProviderDataTable } from './ProviderDataTable';

vi.mock('../../services/api', () => ({
  api: {
    getMultiPlatformComparison: vi.fn(),
  },
}));

afterEach(cleanup);

it('labels provider refinements and offers Use without counting them as conflicts', async () => {
  const platform = {
    platform: 'ancestry', externalId: 'ancestor', url: 'https://www.ancestry.com/', linkedAt: '2026-01-01',
  } as const;
  const fields: MultiPlatformComparison['fields'] = [
    {
      fieldName: 'name', label: 'Name', localValue: 'John Smith',
      providerValues: { ancestry: { value: 'John Adam Smith', status: 'more_detail' } },
    },
    {
      fieldName: 'birthPlace', label: 'Birth Place', localValue: 'Ohio',
      providerValues: { ancestry: { value: 'Texas', status: 'different' } },
    },
    {
      fieldName: 'birthDate', label: 'Birth Date', localValue: null,
      providerValues: { ancestry: { value: '1933', status: 'missing_local' } },
    },
  ];
  vi.mocked(api.getMultiPlatformComparison).mockResolvedValue({
    personId: 'person', canonicalId: 'person', displayName: 'John Smith', fields,
    providers: [{ provider: 'ancestry', isLinked: true }],
    summary: { totalFields: 3, matchingFields: 0, differingFields: 1, missingOnProviders: {} },
    generatedAt: '2026-01-01',
  });

  const noop = vi.fn();
  const noopAsync = vi.fn(async () => {});
  render(
    <ProviderDataTable
      dbId="tree"
      personId="person"
      localData={{ name: 'John Smith', birthPlace: 'Ohio' }}
      augmentation={{ id: 'person', platforms: [platform], photos: [], descriptions: [], updatedAt: '2026-01-01' }}
      hasPhoto={false}
      hasFsPhoto={false}
      hasWikiPhoto={false}
      hasAncestryPhoto={false}
      hasWikiTreePhoto={false}
      hasLinkedInPhoto={false}
      onSyncFromFamilySearch={noopAsync}
      onScrapePhoto={noopAsync}
      onFetchPhoto={noopAsync}
      onShowUploadDialog={noop}
      onShowAncestryUploadDialog={noop}
      onShowLinkInput={noop}
      syncLoading={false}
      scrapeLoading={false}
      fetchingPhotoFrom={null}
    />
  );

  const desktopRow = await screen.findByRole('row', { name: /Ancestry.*John Adam Smith/ });
  expect(within(desktopRow).getByText('1 diff')).toBeTruthy();
  const desktopCell = within(desktopRow).getByRole('cell', { name: /John Adam Smith/ });
  expect(within(desktopCell).getByText('More detail')).toBeTruthy();
  expect(within(desktopCell).getByRole('button', { name: 'Use' })).toBeTruthy();

  const mobileHeader = screen.getByRole('button', { name: /Ancestry.*1 diff/ });
  fireEvent.click(mobileHeader);
  const mobileField = screen.getAllByText('More detail').find(label => !desktopCell.contains(label))
    ?.closest('.border-b');
  expect(mobileField).toBeInstanceOf(HTMLElement);
  expect(within(mobileField as HTMLElement).getByRole('button', { name: 'Use' })).toBeTruthy();
});
