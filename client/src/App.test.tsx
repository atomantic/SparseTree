import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { BrowserRouter, Link, MemoryRouter, Outlet, useParams } from './lib/router';
import { useState } from 'react';
import { afterEach, describe, it, expect, vi } from 'vitest';
import App from './App';
vi.mock('./components/layout/Layout', () => ({ Layout: () => <Outlet /> }));
vi.mock('./components/Dashboard', () => ({ Dashboard: () => <div>Dashboard</div> }));
vi.mock('./components/person/PersonDetail', () => ({ PersonDetail: () => {
  const { dbId, personId } = useParams();
  return <div>Person {dbId}/{personId}</div>;
} }));
vi.mock('./components/ancestry-tree/AncestryTreeView', () => ({ AncestryTreeView: () => {
  const { dbId, personId, viewMode } = useParams();
  return <div>Tree {dbId}/{personId}/{viewMode}</div>;
} }));
vi.mock('./components/search/SearchPage', () => ({ SearchPage: () => {
  const [result, setResult] = useState('');
  return <>
    <button onClick={() => setResult('Results from first tree')}>Run search</button>
    {result && <div>{result}</div>}
    <Link to="/search/second">Second tree</Link>
  </>;
} }));

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

afterEach(cleanup);

describe('production browser routes', () => {
  it.each([
    ['/', 'Dashboard'],
    ['/person/family/ABC', 'Person family/ABC'],
    ['/tree/family/ABC/pedigree', 'Tree family/ABC/pedigree'],
  ])('renders a direct browser entry at %s', async (path, expected) => {
    window.history.replaceState({}, '', path);
    const container = document.createElement('div');
    document.body.append(container);
    const root = createRoot(container);
    try {
      await act(async () => { root.render(<BrowserRouter><App /></BrowserRouter>); });
      expect(container.textContent).toContain(expected);
    } finally {
      await act(async () => root.unmount());
      container.remove();
    }
  });

  it.each(['/this-route-does-not-exist', '/tools/nope', '/db/family/nope'])('renders the not found page for %s', async (path) => {
    render(<MemoryRouter initialEntries={[path]}><App /></MemoryRouter>);
    expect(await screen.findByRole('heading', { name: 'Page not found' })).toBeTruthy();
    expect(screen.getByRole('link', { name: 'Back to Dashboard' }).getAttribute('href')).toBe('/');
  });

  it('does not render the not found page for a known route', async () => {
    render(<MemoryRouter initialEntries={['/person/family/ABC']}><App /></MemoryRouter>);
    expect(await screen.findByText('Person family/ABC')).toBeTruthy();
    expect(screen.queryByRole('heading', { name: 'Page not found' })).toBeNull();
  });

  it('clears tree-scoped page state when Search switches trees', async () => {
    render(
      <MemoryRouter initialEntries={['/search/first']}><App /></MemoryRouter>,
    );

    fireEvent.click(await screen.findByRole('button', { name: 'Run search' }));
    expect(screen.getByText('Results from first tree')).toBeTruthy();
    fireEvent.click(screen.getByRole('link', { name: 'Second tree' }));
    expect(screen.queryByText('Results from first tree')).toBeNull();
    cleanup();
  });
});
