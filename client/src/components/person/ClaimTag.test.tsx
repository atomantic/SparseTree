import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { ListItem } from '../ui/EditableList';
import { ClaimTag } from './ClaimTag';

afterEach(() => cleanup());

function claim(source: string): ListItem {
  return { id: 'claim-id', value: 'Writer', source };
}

describe('ClaimTag', () => {
  it('highlights a local claim and lets the user remove it', () => {
    const onRemove = vi.fn();
    const { container } = render(<ClaimTag item={claim('local')} kind="occupation" onRemove={onRemove} />);

    expect(container.firstElementChild?.className).toContain('bg-app-warning/20');
    fireEvent.click(screen.getByRole('button', { name: 'Remove' }));
    expect(onRemove).toHaveBeenCalledWith('claim-id');
  });

  it('uses the alias highlight for a local alias', () => {
    const { container } = render(<ClaimTag item={claim('local')} kind="alias" onRemove={vi.fn()} />);

    expect(container.firstElementChild?.className).toContain('bg-app-accent/20');
    expect(screen.getByRole('button', { name: 'Remove' })).not.toBeNull();
  });

  it('leaves provider claims unhighlighted and without a remove button', () => {
    const { container } = render(<ClaimTag item={claim('familysearch')} kind="occupation" onRemove={vi.fn()} />);

    expect(container.firstElementChild?.className).toContain('bg-app-bg');
    expect(screen.queryByRole('button', { name: 'Remove' })).toBeNull();
  });
});
