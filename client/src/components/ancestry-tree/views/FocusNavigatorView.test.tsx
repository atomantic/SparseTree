import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import type { AncestryTreeResult } from '@fsf/shared';
import { MemoryRouter } from '../../../lib/router';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { FocusNavigatorView } from './FocusNavigatorView';

const pendingTree: AncestryTreeResult = {
  rootPerson: { id: 'root', name: 'Root Person', gender: 'unknown', lifespan: '', hasMoreAncestors: false },
  parentUnits: [{
    id: 'parents', generation: 1,
    father: { id: 'father', name: 'Father', gender: 'male', lifespan: '', hasMoreAncestors: true },
  }],
  maxGenerationLoaded: 1,
};

afterEach(cleanup);

describe('FocusNavigatorView', () => {
  it('expands an unloaded ancestor and shows loading in both parent slots', async () => {
    let finishExpansion!: () => void;
    const onExpand = vi.fn(() => new Promise<void>(resolve => { finishExpansion = resolve; }));
    render(
      <MemoryRouter>
        <FocusNavigatorView data={pendingTree} dbId="example" onExpand={onExpand} />
      </MemoryRouter>,
    );

    fireEvent.click(screen.getByRole('button', { name: /Father/ }));
    expect(onExpand).toHaveBeenCalledWith({ fatherId: 'father' }, 'expand_father');
    expect(screen.getAllByRole('status')).toHaveLength(2);
    expect(screen.queryByText('Unknown')).toBeNull();

    finishExpansion();
    expect(await screen.findAllByText('Load parents')).toHaveLength(2);
  });

  it('shows Unknown when the focused person has no known or unloaded parents', () => {
    const tree: AncestryTreeResult = {
      ...pendingTree,
      parentUnits: [{
        id: 'parents', generation: 1,
        father: { id: 'father', name: 'Father', gender: 'male', lifespan: '', hasMoreAncestors: false },
      }],
    };
    render(<MemoryRouter><FocusNavigatorView data={tree} dbId="example" /></MemoryRouter>);
    fireEvent.click(screen.getByRole('button', { name: /Father/ }));
    expect(screen.getAllByText('Unknown')).toHaveLength(2);
  });
});
