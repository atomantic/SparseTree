import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { EditableDate } from './EditableDate';
import { EditableField } from './EditableField';

vi.mock('../../lib/toast', () => ({ default: { error: vi.fn() } }));

afterEach(() => cleanup());

describe('editable person fields', () => {
  it('names edit, save, cancel, and revert controls after their field', async () => {
    const onSave = vi.fn(async () => {});
    const onRevert = vi.fn(async () => {});
    render(<EditableField label="Birth place" value="Ohio" isOverridden onSave={onSave} onRevert={onRevert} />);

    fireEvent.click(screen.getByRole('button', { name: 'Edit birth place' }));
    expect(screen.getByRole('textbox', { name: 'Birth place' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Save birth place' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Cancel editing birth place' })).toBeTruthy();
  });

  it('announces invalid date errors and associates them with the field', () => {
    render(<EditableDate label="Birth date" value="1847" onSave={vi.fn(async () => {})} />);

    fireEvent.click(screen.getByRole('button', { name: 'Edit birth date' }));
    const field = screen.getByRole('textbox', { name: 'Birth date' });
    fireEvent.change(field, { target: { value: 'not a date' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save birth date' }));

    const error = screen.getByRole('alert');
    expect(field.getAttribute('aria-invalid')).toBe('true');
    expect(field.getAttribute('aria-describedby')).toBe(error.id);
  });

  it('never submits a surrounding form from its controls', () => {
    const props = { value: '1847', isOverridden: true, onSave: vi.fn(async () => {}), onRevert: vi.fn(async () => {}) };
    render(<><EditableField label="Place" {...props} /><EditableDate label="Date" {...props} /></>);
    const expectPlainButtons = () => {
      for (const button of screen.getAllByRole('button')) expect(button.getAttribute('type')).toBe('button');
    };

    expectPlainButtons();
    fireEvent.click(screen.getByRole('button', { name: 'Edit place' }));
    fireEvent.click(screen.getByRole('button', { name: 'Edit date' }));
    expectPlainButtons();
  });

  it('renders the edited person name as the page heading', () => {
    render(<EditableField label="Name" heading value="Ada Lovelace" onSave={vi.fn(async () => {})} />);
    expect(screen.getByRole('heading', { level: 1, name: 'Ada Lovelace' })).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: 'Edit name' }));
    expect(screen.getByRole('heading', { level: 1, name: 'Ada Lovelace' })).toBeTruthy();
  });
});
