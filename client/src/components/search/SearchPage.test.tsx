import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { afterEach, expect, it, vi } from 'vitest';
import type { PersonWithId } from '@fsf/shared';
import { api } from '../../services/api';
import { SearchPage } from './SearchPage';

vi.mock('../../services/api', () => ({
  api: { search: vi.fn() },
}));
vi.mock('../ai/AiDiscoveryModal', () => ({ AiDiscoveryModal: () => null }));

afterEach(cleanup);

function renderSearch() {
  return render(
    <MemoryRouter initialEntries={['/search/test-tree']}>
      <Routes>
        <Route path="/search/:dbId" element={<SearchPage />} />
      </Routes>
    </MemoryRouter>,
  );
}

it('sorts using focusable header buttons and exposes only the active sort direction', async () => {
  const results: PersonWithId[] = [
    { id: '2', name: 'Zoe', lifespan: '1780-1840', location: 'Berlin', occupation: 'Weaver', living: false, parents: [], children: [] },
    { id: '1', name: 'Ada', lifespan: '1815-1852', location: 'London', occupation: 'Author', living: false, parents: [], children: [] },
  ];
  vi.mocked(api.search).mockResolvedValue({ results, total: 2, page: 1, limit: 50, totalPages: 1 });
  renderSearch();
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
    .mockResolvedValueOnce({ results: [], total: 0, page: 1, limit: 50, totalPages: 0 })
    .mockRejectedValueOnce(new Error('Search unavailable'));
  renderSearch();

  const status = screen.getByRole('status');
  expect(status.textContent).toBe('');
  fireEvent.click(screen.getByRole('button', { name: 'Search' }));
  await within(status).findByText('Found 1 result');

  fireEvent.click(screen.getByRole('button', { name: 'Search' }));
  await within(status).findByText('Found 0 results');
  expect(screen.getByRole('status')).toBe(status);

  fireEvent.click(screen.getByRole('button', { name: 'Search' }));
  await within(status).findByText('Search failed. Please try again.');
  expect(screen.getByRole('status')).toBe(status);
});
