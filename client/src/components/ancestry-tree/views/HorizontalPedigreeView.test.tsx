import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter } from '../../../lib/router';
import { afterEach, expect, it, vi } from 'vitest';
import type { AncestryTreeResult } from '@fsf/shared';
import { HorizontalPedigreeView } from './HorizontalPedigreeView';

const tree: AncestryTreeResult = {
  rootPerson: {
    id: 'root',
    name: 'Synthetic root',
    lifespan: '',
    gender: 'unknown',
    hasMoreAncestors: false,
  },
  maxGenerationLoaded: 4,
};

function isContent(element: HTMLElement) {
  return element.classList.contains('min-w-min') && element.classList.contains('inline-block');
}

function scaleOf(element: HTMLElement) {
  return Number(element.style.transform.match(/scale\(([^)]+)\)/)?.[1] ?? 1);
}

async function settleZoom() {
  // Wait past the 300 ms D3 reset transition, including the first animation frame.
  await act(async () => {
    await new Promise(resolve => setTimeout(resolve, 400));
  });
}

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

it('resets to the same centered scale repeatedly and after zooming', async () => {
  // Happy DOM has no real layout. Model a 1200 x 600 content box whose
  // bounding rect changes with its CSS transform, inside a 1000 x 500 canvas.
  vi.spyOn(HTMLElement.prototype, 'offsetWidth', 'get').mockImplementation(function (this: HTMLElement) {
    return isContent(this) ? 1200 : 1000;
  });
  vi.spyOn(HTMLElement.prototype, 'offsetHeight', 'get').mockImplementation(function (this: HTMLElement) {
    return isContent(this) ? 600 : 500;
  });
  vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockReturnValue(1000);
  vi.spyOn(HTMLElement.prototype, 'clientHeight', 'get').mockReturnValue(500);
  vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (this: HTMLElement) {
    if (!isContent(this)) return new DOMRect(0, 0, 1000, 500);
    const scale = scaleOf(this);
    return new DOMRect(0, 0, 1200 * scale, 600 * scale);
  });

  const { container } = render(
    <MemoryRouter>
      <HorizontalPedigreeView data={tree} dbId="synthetic" />
    </MemoryRouter>,
  );
  const content = container.querySelector<HTMLElement>('.inline-block.min-w-min')!;
  await settleZoom();
  const initial = content.style.transform;
  expect(scaleOf(content)).toBeCloseTo(0.7);
  expect(initial).toBe('translate(80px, 40px) scale(0.7)');

  for (let i = 0; i < 3; i++) {
    fireEvent.click(screen.getByTitle('Reset view'));
    await settleZoom();
    expect(content.style.transform).toBe(initial);
  }

  for (const action of ['Zoom in', 'Zoom out']) {
    fireEvent.click(screen.getByTitle(action));
    await settleZoom();
    expect(scaleOf(content)).not.toBeCloseTo(0.7);
    fireEvent.click(screen.getByTitle('Reset view'));
    await settleZoom();
    expect(content.style.transform).toBe(initial);
  }
}, 10000);
