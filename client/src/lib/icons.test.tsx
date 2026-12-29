import { cleanup, render } from '@testing-library/react';
import { createElement, createRef } from 'react';
import { afterEach, describe, expect, it } from 'vitest';
import * as icons from './icons';
import { X } from './icons';

afterEach(cleanup);

describe('local icons', () => {
  it('renders a shape for every exported icon', () => {
    const { container } = render(
      createElement(
        'div',
        null,
        Object.entries(icons).map(([name, Icon]) => createElement(Icon, { key: name })),
      ),
    );
    const rendered = [...container.querySelectorAll('svg')];

    expect(Object.keys(icons).length).toBeGreaterThan(0);
    expect(rendered).toHaveLength(Object.keys(icons).length);
    expect(rendered.every((svg) => svg.children.length > 0)).toBe(true);
  });

  it('forwards the ref to the SVG element', () => {
    const ref = createRef<SVGSVGElement>();
    const { container } = render(createElement(X, { ref }));
    expect(ref.current).toBe(container.querySelector('svg'));
  });

  it('hides decorative icons from assistive technology and exposes labeled icons', () => {
    const { container, rerender } = render(createElement(X));
    expect(container.querySelector('svg')?.getAttribute('aria-hidden')).toBe('true');

    rerender(createElement(X, { 'aria-label': 'Close dialog' }));
    expect(container.querySelector('svg')?.getAttribute('aria-hidden')).toBeNull();
    expect(container.querySelector('svg')?.getAttribute('aria-label')).toBe('Close dialog');
  });
});
