import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { MemoryRouter } from '../../lib/router';
import { AuditTreeView } from './AuditTreeView';

vi.mock('../../services/api', () => ({
  api: {
    getDatabase: vi.fn().mockResolvedValue({ rootId: 'root' }),
    getAncestryTree: vi.fn().mockResolvedValue({
      rootPerson: { id: 'root', name: 'Root Person', lifespan: '1900–1980', gender: 'male', hasMoreAncestors: false },
      parentUnits: [{
        id: 'parents',
        generation: 1,
        father: { id: 'ancestor', name: 'Ada Example', lifespan: '1870–1940', gender: 'female', hasMoreAncestors: true },
      }],
      maxGenerationLoaded: 1,
    }),
    getAuditIssueOverlay: vi.fn().mockResolvedValue({ issues: {}, auditedPersonIds: [] }),
  },
}));

vi.mock('react-hot-toast', () => ({ default: { error: vi.fn(), success: vi.fn() } }));

afterEach(() => cleanup());

describe('AuditTreeView person cards', () => {
  it('renders one named person link and a named ancestor loading button', async () => {
    render(
      <MemoryRouter>
        <AuditTreeView dbId="db" onPersonIssuesClick={() => {}} />
      </MemoryRouter>,
    );

    const personLink = await screen.findByRole('link', { name: /Ada Example/ });
    expect(personLink.getAttribute('href')).toBe('/person/db/ancestor');
    expect(screen.getAllByRole('link')).toHaveLength(2);
    expect(screen.getByRole('link', { name: /Root Person/ })).toBeTruthy();
    expect(screen.getAllByRole('link', { name: /Ada Example/ })).toHaveLength(1);
    expect(screen.getByRole('button', { name: 'Load ancestors of Ada Example' }).getAttribute('aria-label'))
      .toBe('Load ancestors of Ada Example');
  });
});
