import { cleanup, render } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { SlippyMap } from './SlippyMap';

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

it('requests only viewport tiles plus the border, wrapping columns at the date line', () => {
  vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockReturnValue(256);
  vi.spyOn(HTMLElement.prototype, 'clientHeight', 'get').mockReturnValue(256);
  vi.stubGlobal('devicePixelRatio', 2);

  const { container } = render(
    <SlippyMap
      tiles={{ url: 'https://map.invalid/{z}/{x}/{y}{r}.png', attribution: 'Tile credits' }}
      points={[]}
      lines={[]}
      fitTo={{ south: 0, north: 0, west: 179, east: 179 }}
      renderPopup={() => null}
    />,
  );
  const tiles = [...container.querySelectorAll('img')];
  expect(tiles.map(tile => tile.getAttribute('src'))).toEqual(
    [126, 127, 128, 129].flatMap(row => [253, 254, 255, 0].map(column =>
      `https://map.invalid/8/${column}/${row}@2x.png`,
    )),
  );
  expect(tiles.every(tile => !tile.hasAttribute('referrerpolicy'))).toBe(true);
});
