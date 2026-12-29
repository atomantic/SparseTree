import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from '../../lib/router';
import { afterEach, expect, it, vi } from 'vitest';
import { api } from '../../services/api';
import { PathFinder } from './PathFinder';

vi.mock('../../services/api', () => ({ api: { findPath: vi.fn() } }));

afterEach(cleanup);

it('distinguishes an empty path from a valid zero-generation path', async () => {
  const person = { id: 'A', name: 'Alex', living: false, lifespan: '', parents: [], children: [] };
  vi.mocked(api.findPath)
    .mockResolvedValueOnce({ path: [], length: 0, method: 'shortest' })
    .mockResolvedValueOnce({ path: [person], length: 0, method: 'shortest' });

  render(
    <MemoryRouter initialEntries={['/path/demo']}>
      <Routes>
        <Route path="/path/:dbId" element={<PathFinder />} />
      </Routes>
    </MemoryRouter>
  );

  const target = screen.getByPlaceholderText(/Target ID/);
  const submit = screen.getByRole('button', { name: 'Find Path' });
  fireEvent.change(screen.getByPlaceholderText(/Source ID/), { target: { value: 'A' } });
  fireEvent.change(target, { target: { value: 'B' } });
  fireEvent.click(submit);

  expect(await screen.findByText('No connection found between these two people.')).toBeTruthy();
  expect(screen.queryByRole('heading', { name: /Path Found/ })).toBeNull();

  fireEvent.change(target, { target: { value: 'A' } });
  fireEvent.click(submit);
  expect(await screen.findByRole('heading', { name: /Path Found: 0 generations/ })).toBeTruthy();
  expect(screen.getByRole('link', { name: 'Alex' }).getAttribute('href')).toBe('/person/demo/A');
  expect(screen.queryByText(/No connection found/)).toBeNull();
});
