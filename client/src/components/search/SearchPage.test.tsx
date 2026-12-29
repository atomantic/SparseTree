import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from '../../lib/router';
import { afterEach, expect, it, vi } from 'vitest';
import type { PersonWithId } from '@fsf/shared';
import { api } from '../../services/api';
import { SearchPage } from './SearchPage';

vi.mock('../../services/api', () => ({ api: { search: vi.fn() } }));
vi.mock('../ai/AiDiscoveryModal', () => ({ AiDiscoveryModal: () => null }));

afterEach(() => {
  cleanup();
  vi.resetAllMocks();
});

const renderSearchPage = () => render(
  <MemoryRouter initialEntries={['/search/db']}>
    <Routes><Route path="/search/:dbId" element={<SearchPage />} /></Routes>
  </MemoryRouter>,
);

it('paginates submitted filters and applies draft edits on Search or Enter', async () => {
  vi.mocked(api.search).mockImplementation(async (_dbId, { q, page = 1, limit = 50 }) => ({
    results: [{
      id: 'person', name: `${q} page ${page}`, lifespan: '', gender: 'unknown',
      living: false, parents: [], children: [],
    }],
    total: 92,
    totalPages: 2,
    page,
    limit,
  }));

  render(
    <MemoryRouter initialEntries={['/search/db']}>
      <Routes><Route path="/search/:dbId" element={<SearchPage />} /></Routes>
    </MemoryRouter>,
  );

  const name = screen.getByPlaceholderText('Name, bio, or occupation...');
  const location = screen.getByPlaceholderText('Location...');
  fireEvent.change(name, { target: { value: 'Martin' } });
  fireEvent.change(location, { target: { value: 'Paris' } });
  fireEvent.click(screen.getByRole('button', { name: 'Search' }));
  await screen.findByRole('link', { name: 'Martin page 1' });

  fireEvent.change(name, { target: { value: 'Ada Martin' } });
  fireEvent.change(location, { target: { value: 'Lyon' } });
  fireEvent.click(screen.getByRole('button', { name: 'Next' }));
  await screen.findByRole('link', { name: 'Martin page 2' });
  expect(api.search).toHaveBeenLastCalledWith('db', expect.objectContaining({
    q: 'Martin', location: 'Paris', page: 2,
  }));

  fireEvent.click(screen.getByRole('button', { name: 'Previous' }));
  await screen.findByRole('link', { name: 'Martin page 1' });
  expect(api.search).toHaveBeenLastCalledWith('db', expect.objectContaining({
    q: 'Martin', location: 'Paris', page: 1,
  }));

  fireEvent.click(screen.getByRole('button', { name: 'Next' }));
  await screen.findByRole('link', { name: 'Martin page 2' });
  fireEvent.keyDown(name, { key: 'Enter' });
  await screen.findByRole('link', { name: 'Ada Martin page 1' });
  expect(api.search).toHaveBeenLastCalledWith('db', expect.objectContaining({
    q: 'Ada Martin', location: 'Lyon', page: 1,
  }));

  fireEvent.click(screen.getByRole('button', { name: 'Next' }));
  await screen.findByRole('link', { name: 'Ada Martin page 2' });
  fireEvent.change(name, { target: { value: 'Grace Martin' } });
  fireEvent.click(screen.getByRole('button', { name: 'Search' }));
  await screen.findByRole('link', { name: 'Grace Martin page 1' });
});

it('shows a retryable error instead of empty results when the first search fails', async () => {
  vi.mocked(api.search)
    .mockRejectedValueOnce(new Error('Network unavailable'))
    .mockResolvedValueOnce({
      results: [], total: 0, totalPages: 0, page: 1, limit: 50,
    });

  renderSearchPage();
  const name = screen.getByPlaceholderText('Name, bio, or occupation...');
  fireEvent.change(name, { target: { value: 'Ada' } });
  fireEvent.click(screen.getByRole('button', { name: 'Search' }));

  expect((await screen.findByRole('alert')).textContent).toContain('Search failed: Network unavailable');
  expect(screen.queryByText(/Found .* results/)).toBeNull();
  expect(screen.queryByText('No results found')).toBeNull();

  fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
  await screen.findByText('No results found');
  expect(api.search).toHaveBeenLastCalledWith('db', expect.objectContaining({ q: 'Ada', page: 1 }));
});

it('clears earlier results when a later search fails', async () => {
  vi.mocked(api.search)
    .mockResolvedValueOnce({
      results: [{
        id: 'person', name: 'Ada Lovelace', lifespan: '', gender: 'unknown',
        living: false, parents: [], children: [],
      }], total: 1, totalPages: 1, page: 1, limit: 50,
    })
    .mockRejectedValueOnce(new Error('Server unavailable'));

  renderSearchPage();
  const name = screen.getByPlaceholderText('Name, bio, or occupation...');
  fireEvent.change(name, { target: { value: 'Ada' } });
  fireEvent.click(screen.getByRole('button', { name: 'Search' }));
  expect(await screen.findByRole('link', { name: 'Ada Lovelace' })).not.toBeNull();

  fireEvent.change(name, { target: { value: 'Grace' } });
  fireEvent.click(screen.getByRole('button', { name: 'Search' }));
  expect((await screen.findByRole('alert')).textContent).toContain('Search failed: Server unavailable');
  expect(screen.queryByRole('link', { name: 'Ada Lovelace' })).toBeNull();
  expect(screen.queryByText(/Found .* results/)).toBeNull();
  expect(screen.queryByText('No results found')).toBeNull();
});

it('retries a failed page 2 request on page 2 without showing an empty state while loading', async () => {
  let rejectPageTwo: (error: Error) => void = () => {};
  vi.mocked(api.search)
    .mockResolvedValueOnce({
      results: [{
        id: 'person', name: 'Ada Lovelace', lifespan: '', gender: 'unknown',
        living: false, parents: [], children: [],
      }], total: 60, totalPages: 2, page: 1, limit: 50,
    })
    .mockImplementationOnce(() => new Promise((_resolve, reject) => {
      rejectPageTwo = reject;
    }))
    .mockResolvedValueOnce({
      results: [], total: 60, totalPages: 2, page: 2, limit: 50,
    });

  renderSearchPage();
  const name = screen.getByPlaceholderText('Name, bio, or occupation...');
  fireEvent.change(name, { target: { value: 'Ada' } });
  fireEvent.click(screen.getByRole('button', { name: 'Search' }));
  await screen.findByRole('link', { name: 'Ada Lovelace' });

  fireEvent.click(screen.getByRole('button', { name: 'Next' }));
  expect(api.search).toHaveBeenLastCalledWith('db', expect.objectContaining({ q: 'Ada', page: 2 }));
  expect(screen.queryByText('No results found')).toBeNull();
  expect(screen.queryByText(/Found .* results/)).toBeNull();

  rejectPageTwo(new Error('Page unavailable'));
  expect((await screen.findByRole('alert')).textContent).toContain('Search failed: Page unavailable');

  fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
  await screen.findByText('No results found');
  expect(api.search).toHaveBeenLastCalledWith('db', expect.objectContaining({ q: 'Ada', page: 2 }));
});

it('sorts using focusable header buttons and exposes only the active sort direction', async () => {
  const results: PersonWithId[] = [
    { id: '2', name: 'Zoe', lifespan: '1780-1840', location: 'Berlin', occupation: 'Weaver', living: false, parents: [], children: [] },
    { id: '1', name: 'Ada', lifespan: '1815-1852', location: 'London', occupation: 'Author', living: false, parents: [], children: [] },
  ];
  vi.mocked(api.search).mockResolvedValue({ results, total: 2, page: 1, limit: 50, totalPages: 1 });
  renderSearchPage();
  fireEvent.click(screen.getByRole('button', { name: 'Search' }));

  const table = await screen.findByRole('table');
  for (const label of ['Name', 'Lifespan', 'Location', 'Occupation']) {
    const header = within(table).getByRole('columnheader', { name: label });
    const button = within(header).getByRole<HTMLButtonElement>('button', { name: label });
    expect(button.type).toBe('button');
    expect(button.tabIndex).toBe(0);
  }
  const sortByName = within(table).getByRole('button', { name: 'Name' });
  const namesInOrder = () => within(table).getAllByRole('link').map(link => link.textContent);
  const activeHeader = () => table.querySelectorAll('th[aria-sort]');

  expect(activeHeader()).toHaveLength(0);
  sortByName.focus();
  fireEvent.click(sortByName);
  expect(document.activeElement).toBe(sortByName);
  expect([...activeHeader()]).toEqual([sortByName.closest('th')]);
  expect(activeHeader()[0].getAttribute('aria-sort')).toBe('ascending');
  expect(namesInOrder()).toEqual(['Ada', 'Zoe']);

  fireEvent.click(sortByName);
  expect(activeHeader()[0].getAttribute('aria-sort')).toBe('descending');
  expect(namesInOrder()).toEqual(['Zoe', 'Ada']);

  const lifespanButton = within(table).getByRole('button', { name: 'Lifespan' });
  fireEvent.click(lifespanButton);
  expect([...activeHeader()]).toEqual([lifespanButton.closest('th')]);
  expect(activeHeader()[0].getAttribute('aria-sort')).toBe('ascending');
});

it('announces successful result counts in a status region that stays mounted', async () => {
  const person: PersonWithId = { id: '1', name: 'Ada', lifespan: '1815-1852', living: false, parents: [], children: [] };
  vi.mocked(api.search)
    .mockResolvedValueOnce({ results: [person], total: 1, page: 1, limit: 50, totalPages: 1 })
    .mockResolvedValueOnce({ results: [], total: 0, page: 1, limit: 50, totalPages: 0 });
  renderSearchPage();

  const status = screen.getByRole('status');
  expect(status.textContent).toBe('');
  fireEvent.click(screen.getByRole('button', { name: 'Search' }));
  await within(status).findByText('Found 1 result');

  fireEvent.click(screen.getByRole('button', { name: 'Search' }));
  await within(status).findByText('Found 0 results');
  expect(screen.getByRole('status')).toBe(status);
});
