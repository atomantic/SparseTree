import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import toast from '../../lib/toast';
import { EditableDate } from './EditableDate';
import { EditableField } from './EditableField';

vi.mock('../../lib/toast', () => ({ default: { error: vi.fn() } }));

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

type Save = (value: string) => Promise<void>;

describe.each([
  { name: 'EditableField', Component: EditableField, original: 'Ohio', draft: 'Iowa', refreshed: 'Utah' },
  { name: 'EditableDate', Component: EditableDate, original: '1847', draft: '1850', refreshed: '1860' },
])('$name saving', ({ Component, original, draft, refreshed }) => {
  const ui = (value: string | null, onSave: Save) => <Component label="Item" value={value} onSave={onSave} />;
  const click = (name: string) => act(async () => { fireEvent.click(screen.getByRole('button', { name })); });
  const input = () => screen.getByRole('textbox', { name: 'Item' }) as HTMLInputElement;
  const type = (value: string) => fireEvent.change(input(), { target: { value } });
  const failing = () => vi.fn<Save>().mockRejectedValueOnce(new Error('offline')).mockResolvedValue(undefined);

  async function openAndType(value: string | null, onSave: Save) {
    const view = render(ui(value, onSave));
    await click('Edit item');
    type(draft);
    return view;
  }

  it('closes after a successful save', async () => {
    const onSave = vi.fn<Save>().mockResolvedValue(undefined);
    await openAndType(original, onSave);
    await click('Save item');
    expect(onSave).toHaveBeenCalledWith(draft);
    expect(screen.queryByRole('textbox')).toBeNull();
  });

  it('keeps the draft and focus after a failed save, then closes on retry', async () => {
    const onSave = failing();
    await openAndType(original, onSave);
    input().blur();
    await click('Save item');

    expect(toast.error).toHaveBeenCalledWith('offline');
    expect(input().value).toBe(draft);
    expect(input().disabled).toBe(false);
    expect(document.activeElement).toBe(input());

    await click('Save item');
    expect(onSave).toHaveBeenCalledTimes(2);
    expect(screen.queryByRole('textbox')).toBeNull();
  });

  it('keeps the draft when the parent refreshes after a failed save', async () => {
    const onSave = failing();
    const view = await openAndType(original, onSave);
    await click('Save item');
    view.rerender(ui(refreshed, onSave));
    expect(input().value).toBe(draft);
  });

  it('shows the current value after cancelling a failed save', async () => {
    await openAndType(original, failing());
    await click('Save item');
    await click('Cancel editing item');
    expect(screen.getByText(original)).toBeTruthy();
    await click('Edit item');
    expect(input().value).toBe(original);
  });

  it('shows a value changed outside editing when next opened', async () => {
    const onSave = vi.fn<Save>();
    const view = render(ui(original, onSave));
    view.rerender(ui(refreshed, onSave));
    await click('Edit item');
    expect(input().value).toBe(refreshed);
  });

  it('does not save back a stale value from an untouched editor', async () => {
    const onSave = vi.fn<Save>();
    const view = render(ui(original, onSave));
    await click('Edit item');
    view.rerender(ui(refreshed, onSave));
    await click('Save item');
    expect(onSave).not.toHaveBeenCalled();
  });

  it('closes an unchanged empty field without saving', async () => {
    const onSave = vi.fn<Save>();
    await openAndType(null, onSave);
    type('');
    await click('Save item');
    expect(onSave).not.toHaveBeenCalled();
    expect(screen.queryByRole('textbox')).toBeNull();
  });

  it('saves once and ignores Escape while a save is in flight', async () => {
    let finish = () => {};
    const onSave = vi.fn<Save>(() => new Promise<void>(resolve => { finish = resolve; }));
    await openAndType(original, onSave);
    fireEvent.keyDown(input(), { key: 'Enter' });
    fireEvent.keyDown(input(), { key: 'Enter' });
    fireEvent.keyDown(input(), { key: 'Escape' });
    expect(onSave).toHaveBeenCalledTimes(1);
    expect(input().value).toBe(draft);
    await act(async () => finish());
    expect(screen.queryByRole('textbox')).toBeNull();
  });
});
