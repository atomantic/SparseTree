import { StrictMode, type ReactElement } from 'react';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { Link, MemoryRouter, Route, Routes, useLocation, useNavigate } from '../../lib/router';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { Layout } from './Layout';

vi.mock('./Sidebar', () => ({ Sidebar: () => <><Link to="/section">Section</Link><Link to="/broken">Broken page</Link></> }));
afterEach(cleanup);

function Section() {
  const navigate = useNavigate();
  const { pathname } = useLocation();
  return (
    <button
      onClick={() => navigate('/section/second-tab', { replace: true })}
      aria-pressed={pathname === '/section/second-tab'}
    >
      Second tab
    </button>
  );
}

function BrokenPage(): ReactElement {
  throw new Error('draw failed');
}

function renderLayout() {
  render(
    <StrictMode>
      <MemoryRouter>
        <Routes>
          <Route element={<Layout />}>
            <Route index element={<Link to="/section">Open section</Link>} />
            <Route path="section" element={<Section />} />
            <Route path="section/second-tab" element={<Section />} />
            <Route path="broken" element={<BrokenPage />} />
          </Route>
        </Routes>
      </MemoryRouter>
    </StrictMode>,
  );
}

describe('layout keyboard navigation', () => {
  it('places the skip link before the sidebar and focuses the main landmark on activation', () => {
    renderLayout();
    const main = screen.getByRole('main');
    const skipLink = screen.getByRole('link', { name: 'Skip to content' });

    expect(document.activeElement).toBe(document.body);
    expect(screen.getAllByRole('link')[0]).toBe(skipLink);
    expect(skipLink.getAttribute('href')).toBe('#main');
    expect(main.id).toBe('main');
    expect(main.tabIndex).toBe(-1);

    skipLink.focus();
    fireEvent.click(skipLink);
    expect(document.activeElement).toBe(main);
  });

  it.each(['Section', 'Open section'])('focuses main when following the %s link', (name) => {
    renderLayout();
    const link = screen.getByRole('link', { name });
    link.focus();
    fireEvent.click(link);
    expect(document.activeElement).toBe(screen.getByRole('main'));
    expect(screen.getByRole('button', { name: 'Second tab' })).toBeTruthy();
  });

  it('contains page drawing errors and resets after choosing another page', () => {
    const consoleError = vi.spyOn(console, 'error').mockImplementation(() => {});
    try {
      renderLayout();
      fireEvent.click(screen.getByRole('link', { name: 'Broken page' }));
      expect(screen.getByRole('alert').textContent).toContain('This page could not be displayed');
      expect(screen.getByRole('main')).toBeTruthy();
      expect(screen.getByRole('link', { name: 'Section' })).toBeTruthy();
      fireEvent.click(screen.getByRole('link', { name: 'Section' }));
      expect(screen.queryByRole('alert')).toBeNull();
      expect(screen.getByRole('button', { name: 'Second tab' })).toBeTruthy();
    } finally {
      consoleError.mockRestore();
    }
  });

  it('keeps tab focus when its route changes with replace', () => {
    renderLayout();
    fireEvent.click(screen.getByRole('link', { name: 'Section' }));
    const tab = screen.getByRole('button', { name: 'Second tab' });
    tab.focus();
    fireEvent.click(tab);
    expect(tab.getAttribute('aria-pressed')).toBe('true');
    expect(document.activeElement).toBe(tab);
  });
});
