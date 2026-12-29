import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { BrowserRouter, Link, MemoryRouter, Outlet, useParams } from 'react-router-dom';
import { useState } from 'react';
import { describe, it, expect, vi } from 'vitest';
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
