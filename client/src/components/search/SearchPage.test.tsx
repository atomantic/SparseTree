import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { afterEach, expect, it, vi } from 'vitest';
import { api } from '../../services/api';
import { SearchPage } from './SearchPage';

vi.mock('../../services/api', () => ({ api: { search: vi.fn() } }));
vi.mock('../ai/AiDiscoveryModal', () => ({ AiDiscoveryModal: () => null }));

afterEach(cleanup);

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
