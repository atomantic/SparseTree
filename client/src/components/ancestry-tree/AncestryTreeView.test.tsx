import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import type { AncestryTreeResult } from '@fsf/shared';
import { api } from '../../services/api';
import { AncestryTreeView } from './AncestryTreeView';

vi.mock('../../services/api', () => ({
  api: {
    getAncestryTree: vi.fn(),
  },
}));

const treeData: AncestryTreeResult = {
  rootPerson: { id: 'root', name: 'Root Person', gender: 'unknown', lifespan: '1980–', hasMoreAncestors: false },
  parentUnits: [],
  maxGenerationLoaded: 1,
};

afterEach(cleanup);

describe('ancestry tree view menu accessibility', () => {
  it('announces the selected view and returns focus to the expanded menu button on Escape', async () => {
    vi.mocked(api.getAncestryTree).mockResolvedValue(treeData);
    render(
      <MemoryRouter initialEntries={['/tree/db/root/fan']}>
        <Routes>
          <Route path="/tree/:dbId/:personId/:viewMode" element={<AncestryTreeView />} />
        </Routes>
      </MemoryRouter>,
    );

    const menuButton = await screen.findByRole('button', { name: /Fan Chart/ });
    expect(menuButton.getAttribute('aria-expanded')).toBe('false');
    fireEvent.click(menuButton);

    expect(menuButton.getAttribute('aria-expanded')).toBe('true');
    expect(screen.getByRole('button', { name: /Radial pedigree/ }).getAttribute('aria-current')).toBe('page');

    fireEvent.keyDown(window, { key: 'Escape' });

    expect(menuButton.getAttribute('aria-expanded')).toBe('false');
    expect(document.activeElement).toBe(menuButton);
  });
});
