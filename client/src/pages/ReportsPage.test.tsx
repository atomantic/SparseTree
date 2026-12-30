import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, expect, it, vi } from 'vitest';
import { ReportsPage } from './ReportsPage';

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

it('opens the coverage report through the test-runner API', async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  vi.stubGlobal('EventSource', class {
    addEventListener() {}
    removeEventListener() {}
    close() {}
  });
  vi.stubGlobal('fetch', vi.fn(async (url: string) => Response.json({
    success: true,
    data: url.endsWith('/test-runner/reports') ? { codeCoverage: true } : null,
  })));
  const open = vi.spyOn(window, 'open').mockReturnValue(null);
  const container = document.createElement('div');
  const root = createRoot(container);

  await act(async () => root.render(<ReportsPage />));
  const view = [...container.querySelectorAll('button')].find(button => button.textContent === 'View Report');
  await act(async () => view?.click());

  expect(open).toHaveBeenCalledWith('/api/test-runner/reports/code-coverage/index.html', '_blank');
  await act(async () => root.unmount());
});
