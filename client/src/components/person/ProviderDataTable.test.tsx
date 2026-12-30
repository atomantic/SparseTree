import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { useState, type ComponentProps } from 'react';
import type { EditablePlatform, MultiPlatformComparison, PersonAugmentation } from '@fsf/shared';
import { api } from '../../services/api';
import { ProviderDataTable } from './ProviderDataTable';

vi.mock('../../services/api', () => ({
  api: {
    removePlatformLink: vi.fn(),
    useProviderPhoto: vi.fn(),
    getFsPhotoUrl: () => '/fs.jpg',
    getAncestryPhotoUrl: () => '/ancestry.jpg',
    getWikiTreePhotoUrl: () => '/wikitree.jpg',
    getWikiPhotoUrl: () => '/wiki.jpg',
    getLinkedInPhotoUrl: () => '/linkedin.jpg',
    getMultiPlatformComparison: vi.fn().mockRejectedValue(new Error('No comparison fixture')),
  },
}));

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

type PhotoFlags = {
  hasFsPhoto: boolean;
  hasAncestryPhoto: boolean;
  hasWikiTreePhoto: boolean;
  hasWikiPhoto: boolean;
  hasLinkedInPhoto: boolean;
};

// FamilySearch's desktop row is always shown as linked and has no augmentation platform entry.
function renderProviders(
  provider: EditablePlatform | null = 'ancestry',
  { photos = {}, localData = { name: 'John Smith', birthPlace: 'Ohio' }, ...props }: {
    photos?: Partial<PhotoFlags>;
  } & Partial<ComponentProps<typeof ProviderDataTable>> = {},
) {
  const platforms = provider ? [{
    platform: provider, externalId: 'ancestor', url: 'https://www.ancestry.com/', linkedAt: '2026-01-01',
  }] : [];
  const flags: PhotoFlags = {
    hasFsPhoto: false, hasAncestryPhoto: false, hasWikiTreePhoto: false, hasWikiPhoto: false, hasLinkedInPhoto: false,
    ...photos,
  };
  const onFetchPhoto = vi.fn(async (_platform: string) => {});
  const onScrapePhoto = vi.fn(async () => {});
  const onShowLinkInput = vi.fn();
  const onShowAncestryUploadDialog = vi.fn();
  const noopAsync = vi.fn(async () => {});
  function Providers() {
    const [augmentation, setAugmentation] = useState<PersonAugmentation>({
      id: 'person', platforms, photos: [], descriptions: [], updatedAt: '2026-01-01',
    });
    return <ProviderDataTable
      dbId="tree"
      personId="person"
      localData={localData}
      augmentation={augmentation}
      onAugmentationChanged={setAugmentation}
      hasPhoto={false}
      {...flags}
      onSyncFromFamilySearch={noopAsync}
      onScrapePhoto={onScrapePhoto}
      onFetchPhoto={onFetchPhoto}
      onShowUploadDialog={vi.fn()}
      onShowAncestryUploadDialog={onShowAncestryUploadDialog}
      onShowLinkInput={onShowLinkInput}
      syncLoading={false}
      scrapeLoading={false}
      fetchingPhotoFrom={null}
      {...props}
    />;
  }
  render(<Providers />);
  return { onFetchPhoto, onScrapePhoto, onShowLinkInput, onShowAncestryUploadDialog };
}

it.each([
  ['wikipedia', 'Wikipedia', 'LinkedIn'],
  ['linkedin', 'LinkedIn', 'Wikipedia'],
] as const)('only offers desktop photo fetch for the linked provider %s', (provider, linkedName, unlinkedName) => {
  const { onFetchPhoto } = renderProviders(provider);
  const linkedRow = screen.getByRole('row', { name: new RegExp(`^${linkedName}`) });
  const unlinkedRow = screen.getByRole('row', { name: new RegExp(`^${unlinkedName}`) });

  const fetch = within(linkedRow).getByRole('button', { name: `Fetch photo from ${linkedName}` });
  fireEvent.click(fetch);
  expect(onFetchPhoto).toHaveBeenCalledExactlyOnceWith(provider);
  expect(within(unlinkedRow).queryByRole('button', { name: /Fetch photo from/ })).toBeNull();
});

it.each([
  ['familysearch', 'FamilySearch', null],
  ['ancestry', 'Ancestry', 'ancestry'],
  ['wikitree', 'WikiTree', 'wikitree'],
  ['wikipedia', 'Wikipedia', 'wikipedia'],
  ['linkedin', 'LinkedIn', 'linkedin'],
] as const)('renders a named desktop fetch button for linked %s without a photo', (key, name, platform) => {
  const { onFetchPhoto, onScrapePhoto } = renderProviders(platform);
  const table = screen.getByRole('table');
  const fetch = within(table).getByRole('button', { name: `Fetch photo from ${name}` });
  expect(fetch.getAttribute('type')).toBe('button');
  expect(fetch.getAttribute('title')).toBe('Fetch this photo');
  fireEvent.click(fetch);
  if (key === 'familysearch') {
    expect(onScrapePhoto).toHaveBeenCalledOnce();
    expect(onFetchPhoto).not.toHaveBeenCalled();
  } else {
    expect(onFetchPhoto).toHaveBeenCalledExactlyOnceWith(key);
    expect(onScrapePhoto).not.toHaveBeenCalled();
  }
});

it.each([
  ['ancestry', 'Ancestry', { hasAncestryPhoto: true }],
  ['wikitree', 'WikiTree', { hasWikiTreePhoto: true }],
] as const)('sets the existing %s photo as primary through an accessibly named button', async (platform, name, photos) => {
  vi.mocked(api.useProviderPhoto).mockResolvedValueOnce({ photoPath: '/photo.jpg', provider: platform, message: 'ok' });
  renderProviders(platform, { photos });
  const table = screen.getByRole('table');
  const use = within(table).getByRole('button', { name: `Use ${name} photo as primary` });
  expect(use.getAttribute('type')).toBe('button');
  expect(use.getAttribute('aria-busy')).toBe('false');
  fireEvent.click(use);
  await waitFor(() => expect(api.useProviderPhoto).toHaveBeenCalledWith('tree', 'person', platform));
  expect(within(table).queryByRole('button', { name: new RegExp(`Fetch photo from ${name}`) })).toBeNull();
});

it('labels provider refinements and offers Use without counting them as conflicts', async () => {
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
  vi.mocked(api.getMultiPlatformComparison).mockResolvedValueOnce({
    personId: 'person', canonicalId: 'person', displayName: 'John Smith', fields,
    providers: [{ provider: 'ancestry', isLinked: true }],
    summary: { totalFields: 3, matchingFields: 0, differingFields: 1, missingOnProviders: {} },
    generatedAt: '2026-01-01',
  });

  renderProviders();

  const desktopRow = await screen.findByRole('row', { name: /Ancestry.*John Adam Smith/ });
  expect(within(desktopRow).getByText('1 diff')).toBeTruthy();
  const desktopCell = within(desktopRow).getByRole('cell', { name: /John Adam Smith/ });
  expect(within(desktopCell).getByText('More detail')).toBeTruthy();
  expect(within(desktopCell).getByRole('button', { name: 'Use Name from Ancestry' })).toBeTruthy();

  const mobileHeader = screen.getByRole('button', { name: /Ancestry.*1 diff/ });
  fireEvent.click(mobileHeader);
  const mobileField = screen.getAllByText('More detail').find(label => !desktopCell.contains(label))
    ?.closest('.border-b');
  expect(mobileField).toBeInstanceOf(HTMLElement);
  expect(within(mobileField as HTMLElement).getByRole('button', { name: 'Use Name from Ancestry' })).toBeTruthy();
});

it.each([
  ['familysearch', 'FamilySearch', 'ancestry'],
  ['ancestry', 'Ancestry', 'ancestry'],
  ['wikitree', 'WikiTree', 'wikitree'],
] as const)('shows the %s difference count in both layouts', async (provider, name, linked) => {
  vi.mocked(api.getMultiPlatformComparison).mockResolvedValueOnce({
    personId: 'person', canonicalId: 'person', displayName: 'John Smith',
    fields: [
      {
        fieldName: 'birthPlace', label: 'Birth Place', localValue: 'Ohio',
        providerValues: { [provider]: { value: 'Texas', status: 'different' } },
      },
      {
        fieldName: 'birthDate', label: 'Birth Date', localValue: '1932',
        providerValues: { [provider]: { value: '1933', status: 'different' } },
      },
    ],
    providers: [{ provider, isLinked: true }],
    summary: { totalFields: 2, matchingFields: 0, differingFields: 2, missingOnProviders: {} },
    generatedAt: '2026-01-01',
  });
  renderProviders(linked);

  const desktopRow = await screen.findByRole('row', { name: new RegExp(`^${name}.*2 diff`) });
  expect(within(desktopRow).queryByText('Linked')).toBeNull();
  expect(screen.getByRole('button', { name: `${name} 2 diff` })).toBeTruthy();
});

it('names every icon action in the desktop table', () => {
  renderProviders('ancestry', { onProcessAncestryHints: vi.fn(async () => {}) });
  const table = within(screen.getByRole('table'));
  for (const name of [
    'Download from FamilySearch', 'Upload to FamilySearch',
    'Download from Ancestry', 'Upload to Ancestry', 'Process free hints on Ancestry',
  ]) {
    expect(table.getByRole('button', { name }).getAttribute('type')).toBe('button');
  }
});

it('processes Ancestry hints from the card and the table', () => {
  const onProcessAncestryHints = vi.fn(async () => {});
  renderProviders('ancestry', { onProcessAncestryHints });
  const hints = screen.getAllByRole('button', { name: 'Process free hints on Ancestry' });
  expect(hints).toHaveLength(2);
  hints.forEach(button => fireEvent.click(button));
  expect(onProcessAncestryHints).toHaveBeenCalledTimes(2);
});

it('disables both Ancestry hints buttons while hints are processing', () => {
  const onProcessAncestryHints = vi.fn(async () => {});
  renderProviders('ancestry', { onProcessAncestryHints, hintsProcessing: true });
  const hints = screen.getAllByRole<HTMLButtonElement>('button', { name: 'Process free hints on Ancestry' });
  expect(hints).toHaveLength(2);
  hints.forEach(button => {
    expect(button.disabled).toBe(true);
    expect(button.querySelector('.animate-spin')).toBeTruthy();
    fireEvent.click(button);
  });
  expect(onProcessAncestryHints).not.toHaveBeenCalled();
});

it.each([
  ['Ancestry is not linked', 'wikitree', { onProcessAncestryHints: vi.fn(async () => {}) }],
  ['no hints handler is provided', 'ancestry', {}],
] as const)('hides hints when %s', (_case, linked, props) => {
  renderProviders(linked, props);
  expect(screen.queryByRole('button', { name: 'Process free hints on Ancestry' })).toBeNull();
});

it.each(['different', 'more_detail'] as const)('offers Use for a missing parent and hides it for a parent marked %s', async status => {
  vi.mocked(api.getMultiPlatformComparison).mockResolvedValueOnce({
    personId: 'person', canonicalId: 'person', displayName: 'John Smith',
    fields: [
      {
        fieldName: 'fatherName', label: 'Father', localValue: 'Local Father',
        providerValues: { ancestry: { value: 'Provider Father', status } },
      },
      {
        fieldName: 'motherName', label: 'Mother', localValue: null,
        providerValues: { ancestry: { value: 'Provider Mother', status: 'missing_local' } },
      },
    ],
    providers: [{ provider: 'ancestry', isLinked: true }],
    summary: { totalFields: 2, matchingFields: 0, differingFields: Number(status === 'different'), missingOnProviders: {} },
    generatedAt: '2026-01-01',
  });

  renderProviders();

  const desktopRow = await screen.findByRole('row', { name: /Ancestry.*Provider Father/ });
  expect(within(desktopRow).queryByRole('button', { name: 'Use Father from Ancestry' })).toBeNull();
  expect(within(desktopRow).getByRole('button', { name: 'Use Mother from Ancestry' })).toBeTruthy();

  fireEvent.click(screen.getByRole('button', { name: /^Ancestry/ }));
  expect(screen.getAllByRole('button', { name: 'Use Mother from Ancestry' })).toHaveLength(2);
  expect(screen.queryByRole('button', { name: 'Use Father from Ancestry' })).toBeNull();
});

// Happy DOM does not synthesize the native click from a key press.
function pressButton(button: HTMLElement, key: 'Enter' | ' ') {
  expect(button).toBeInstanceOf(HTMLButtonElement);
  expect(document.activeElement).toBe(button);
  expect(fireEvent.keyDown(button, { key })).toBe(true);
  expect(fireEvent.keyUp(button, { key })).toBe(true);
  fireEvent.click(button, { detail: 0 });
}

it('allows keyboard activation of card actions independently of the card toggle', () => {
  const { onShowAncestryUploadDialog, onShowLinkInput } = renderProviders();
  const ancestryToggle = screen.getByRole('button', { name: 'Ancestry Linked' });
  const upload = screen.getAllByRole('button', { name: 'Upload to Ancestry' })[0];
  upload.focus();
  pressButton(upload, 'Enter');
  expect(onShowAncestryUploadDialog).toHaveBeenCalledOnce();
  expect(ancestryToggle.getAttribute('aria-expanded')).toBe('false');

  const wikiTreeToggle = screen.getByRole('button', { name: /^WikiTree/ });
  const link = screen.getAllByRole('button', { name: 'Link WikiTree' })[0];
  link.focus();
  pressButton(link, ' ');
  expect(onShowLinkInput).toHaveBeenCalledWith('wikitree');
  expect(wikiTreeToggle.getAttribute('aria-expanded')).toBe('false');

  const profile = screen.getByRole('link', { name: 'Open Ancestry profile' });
  expect(profile.getAttribute('href')).toBe('https://www.ancestry.com/');
  expect(ancestryToggle.contains(profile)).toBe(false);
  expect(ancestryToggle.contains(upload)).toBe(false);
});

it('keeps keyboard focus on the toggle as its expanded state changes', () => {
  renderProviders();
  const toggle = screen.getByRole('button', { name: 'Ancestry Linked' });
  toggle.focus();
  expect(toggle.getAttribute('aria-expanded')).toBe('false');

  pressButton(toggle, 'Enter');
  expect(toggle.getAttribute('aria-expanded')).toBe('true');
  expect(document.activeElement).toBe(toggle);

  pressButton(toggle, ' ');
  expect(toggle.getAttribute('aria-expanded')).toBe('false');
  expect(document.activeElement).toBe(toggle);
});

it.each([
  ['ancestry', 'Ancestry'],
  ['wikitree', 'WikiTree'],
  ['wikipedia', 'Wikipedia'],
  ['linkedin', 'LinkedIn'],
] as const)('offers change and confirmed removal for %s on both layouts and returns focus to Link', async (platform, name) => {
  const { onShowLinkInput } = renderProviders(platform);
  const change = screen.getAllByRole('button', { name: `Change link for ${name}` });
  const remove = screen.getAllByRole('button', { name: `Remove link for ${name}` });
  expect(change).toHaveLength(2);
  expect(remove).toHaveLength(2);

  change[0].focus();
  pressButton(change[0], 'Enter');
  expect(onShowLinkInput).toHaveBeenCalledWith(platform);

  remove[0].focus();
  pressButton(remove[0], ' ');
  const dialog = screen.getByRole('dialog', { name: `Remove ${name} link?` });
  expect(within(dialog).getByText('Downloaded photos will stay on this person.')).toBeTruthy();
  const cancel = within(dialog).getByRole('button', { name: 'Cancel' });
  await waitFor(() => expect(document.activeElement).toBe(cancel));
  pressButton(cancel, 'Enter');
  expect(api.removePlatformLink).not.toHaveBeenCalled();
  expect(document.activeElement).toBe(remove[0]);

  vi.mocked(api.removePlatformLink).mockResolvedValueOnce({
    id: 'person', platforms: [], photos: [], descriptions: [], updatedAt: '2026-01-01',
  });
  remove[1].focus();
  pressButton(remove[1], 'Enter');
  const confirmation = screen.getByRole('dialog', { name: `Remove ${name} link?` });
  const confirm = within(confirmation).getByRole('button', { name: 'Remove link' });
  await waitFor(() => expect(document.activeElement).toBe(within(confirmation).getByRole('button', { name: 'Cancel' })));
  confirm.focus();
  pressButton(confirm, 'Enter');

  const desktopRow = screen.getByRole('row', { name: new RegExp(name) });
  const link = await within(desktopRow).findByRole('button', { name: `Link ${name}` });
  expect(within(desktopRow).getByText('Not linked')).toBeTruthy();
  expect(api.removePlatformLink).toHaveBeenCalledWith('person', platform);
  await waitFor(() => expect(document.activeElement).toBe(link));
});

it.each([
  ['deceased without a death date', { living: false }, 'Unknown'],
  ['living without a death date', { living: true }, 'Living'],
  ['without living status', {}, null],
  ['with a recorded death date', { deathDate: '4 Apr 1980', living: false }, '4 Apr 1980'],
] as const)('shows the death field for %s in both layouts', (_case, extra, expected) => {
  renderProviders('ancestry', { localData: { name: 'John Smith', ...extra } });
  expect(screen.queryAllByText('Living')).toHaveLength(expected === 'Living' ? 2 : 0);
  expect(screen.queryAllByText('Unknown')).toHaveLength(expected === 'Unknown' ? 2 : 0);
  if (expected && expected !== 'Living' && expected !== 'Unknown') {
    expect(screen.getAllByText(expected)).toHaveLength(2);
  }
});
