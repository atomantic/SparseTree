import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Toaster, toast } from './toast';

beforeEach(() => vi.useFakeTimers());
afterEach(() => { cleanup(); vi.runOnlyPendingTimers(); vi.useRealTimers(); });

describe('toast', () => {
  it('expires success and error messages at their own durations while loading stays', () => {
    render(<Toaster />);
    act(() => { toast.success('Saved'); toast.error('Failed'); toast.loading('Working'); });
    act(() => vi.advanceTimersByTime(2000));
    expect(screen.queryByText('Saved')).toBeNull();
    expect(screen.getByText('Failed')).toBeTruthy();
    expect(screen.getByText('Working')).toBeTruthy();
    act(() => vi.advanceTimersByTime(2000));
    expect(screen.queryByText('Failed')).toBeNull();
    expect(screen.getByText('Working')).toBeTruthy();
  });

  it('replaces a matching id and restarts its timer', () => {
    render(<Toaster />);
    act(() => toast.success('Original', { id: 'same' }));
    act(() => vi.advanceTimersByTime(1500));
    act(() => toast.error('Updated', { id: 'same' }));
    expect(screen.queryByText('Original')).toBeNull();
    expect(screen.getByText('Updated')).toBeTruthy();
    act(() => vi.advanceTimersByTime(2000));
    expect(screen.getByText('Updated')).toBeTruthy();
    act(() => vi.advanceTimersByTime(2000));
    expect(screen.queryByText('Updated')).toBeNull();
  });

  it('pauses a message while hovered and resumes its remaining time', () => {
    render(<Toaster />);
    act(() => toast.success('Hover me'));
    const message = screen.getByText('Hover me').parentElement!;
    act(() => vi.advanceTimersByTime(1000));
    fireEvent.mouseEnter(message);
    act(() => vi.advanceTimersByTime(3000));
    expect(screen.getByText('Hover me')).toBeTruthy();
    fireEvent.mouseLeave(message);
    act(() => vi.advanceTimersByTime(999));
    expect(screen.getByText('Hover me')).toBeTruthy();
    act(() => vi.advanceTimersByTime(1));
    expect(screen.queryByText('Hover me')).toBeNull();
  });

  it('keeps a loading result paused if it is replaced while hovered', () => {
    render(<Toaster />);
    const id = 'photo-fetch';
    act(() => toast.loading('Fetching photo', { id }));
    fireEvent.mouseEnter(screen.getByText('Fetching photo').parentElement!);
    act(() => toast.success('Photo downloaded', { id }));
    act(() => vi.advanceTimersByTime(3000));
    expect(screen.queryByText('Fetching photo')).toBeNull();
    const result = screen.getByText('Photo downloaded');
    fireEvent.mouseLeave(result.parentElement!);
    act(() => vi.advanceTimersByTime(2000));
    expect(screen.queryByText('Photo downloaded')).toBeNull();
  });

  it('dismisses messages and keeps only the newest twenty', () => {
    render(<Toaster />);
    act(() => { for (let index = 0; index < 21; index += 1) toast(`Message ${index}`, { id: `message-${index}` }); });
    expect(screen.queryByText('Message 0')).toBeNull();
    expect(screen.getByText('Message 20')).toBeTruthy();
    act(() => toast.dismiss('message-20'));
    expect(screen.queryByText('Message 20')).toBeNull();
  });
});
