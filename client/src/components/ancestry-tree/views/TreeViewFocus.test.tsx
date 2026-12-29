import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import type { AncestryPersonCard, AncestryTreeResult } from '@fsf/shared';
import { MemoryRouter } from '../../../lib/router';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { HorizontalPedigreeView } from './HorizontalPedigreeView';
import { VerticalFamilyView } from './VerticalFamilyView';

const root: AncestryPersonCard = {
  id: 'root', name: 'Root Person', gender: 'unknown', lifespan: '1980–', hasMoreAncestors: false,
};
const father: AncestryPersonCard = {
  id: 'father', name: 'Father', gender: 'male', lifespan: '1950–', hasMoreAncestors: false,
};
const grandfather: AncestryPersonCard = {
  id: 'grandfather', name: 'Grandfather', gender: 'male', lifespan: '1920–', hasMoreAncestors: false,
};
const greatGrandfather: AncestryPersonCard = {
  id: 'great-grandfather', name: 'Great Grandfather', gender: 'male', lifespan: '1890–', hasMoreAncestors: false,
};
const greatGrandmother: AncestryPersonCard = {
  id: 'great-grandmother', name: 'Great Grandmother', gender: 'female', lifespan: '1895–', hasMoreAncestors: false,
};

const data: AncestryTreeResult = {
  rootPerson: root,
  parentUnits: [{ id: 'parents', generation: 1, father }],
  maxGenerationLoaded: 4,
};

afterEach(cleanup);

describe('ancestry tree focus', () => {
  it('limits horizontal ancestors to the selected generation count and follows newly loaded depth', () => {
    const fifthGeneration = { ...father, id: 'fifth-generation', name: 'Fifth Generation' };
    const fourthGeneration = { ...father, id: 'fourth-generation', name: 'Fourth Generation' };
    const fullTree: AncestryTreeResult = {
      ...data,
      parentUnits: [{
        id: 'parents', generation: 1, father,
        fatherParentUnits: [{
          id: 'grandparents', generation: 2, father: grandfather,
          fatherParentUnits: [{
            id: 'great-grandparents', generation: 3, father: greatGrandfather,
            fatherParentUnits: [{
              id: 'fourth-generation-parents', generation: 4, father: fourthGeneration,
              fatherParentUnits: [{ id: 'fifth-generation-parents', generation: 5, father: fifthGeneration }],
            }],
          }],
        }],
      }],
    };
    const view = (treeData: AncestryTreeResult) => (
      <MemoryRouter><HorizontalPedigreeView data={treeData} dbId="example" /></MemoryRouter>
    );
    const { rerender } = render(view(fullTree));

    expect(screen.getByText('4', { selector: 'span' })).toBeTruthy();
    expect(screen.getByRole('link', { name: /^Fourth Generation/ })).toBeTruthy();

    fireEvent.click(screen.getByTitle('Show fewer generations'));
    fireEvent.click(screen.getByTitle('Show fewer generations'));
    expect(screen.getByText('2', { selector: 'span' })).toBeTruthy();
    expect(screen.queryByRole('link', { name: /^Great Grandfather/ })).toBeNull();

    rerender(view({ ...fullTree, maxGenerationLoaded: 5 }));
    expect(screen.getByText('5', { selector: 'span' })).toBeTruthy();
    expect(screen.getByRole('link', { name: /^Fifth Generation/ })).toBeTruthy();
  });

  it.each([
    ['one parent', undefined],
    ['two parents', greatGrandmother],
  ] as const)('keeps focus on the vertical toggle for a branch with %s', (_label, mother) => {
    const verticalData: AncestryTreeResult = {
      ...data,
      parentUnits: [{
        id: 'parents', generation: 1, father,
        fatherParentUnits: [{
          id: 'grandparents', generation: 2, father: grandfather,
          fatherParentUnits: [{
            id: 'great-grandparents', generation: 3, father: greatGrandfather,
            mother,
          }],
        }],
      }],
    };

    render(<MemoryRouter><VerticalFamilyView data={verticalData} dbId="example" /></MemoryRouter>);
    const toggle = screen.getByRole('button', { name: 'Show ancestors' });
    toggle.focus();
    fireEvent.click(toggle);

    expect(screen.getByRole('link', { name: /^Great Grandfather/ })).toBeTruthy();
    expect(toggle.title).toBe('Hide ancestors');
    expect(document.activeElement).toBe(toggle);

    fireEvent.click(toggle);

    expect(screen.queryByRole('link', { name: /^Great Grandfather/ })).toBeNull();
    expect(toggle.title).toBe('Show ancestors');
    expect(document.activeElement).toBe(toggle);
  });

  it.each([true, false])('can reopen branches with shared great-grandparents (close last opened first: %s)', (closeLastFirst) => {
    const mother = { ...father, id: 'mother', name: 'Mother', gender: 'female' } as const;
    const otherGrandfather = { ...grandfather, id: 'other-grandfather', name: 'Other Grandfather' };
    const paternalGrandmother = { ...greatGrandmother, id: 'paternal-grandmother', name: 'Paternal Grandmother' };
    const maternalGrandmother = { ...greatGrandmother, id: 'maternal-grandmother', name: 'Maternal Grandmother' };
    const sharedParents = [{
      id: 'shared-parents', generation: 3, father: greatGrandfather, mother: greatGrandmother,
    }];
    const sharedTree: AncestryTreeResult = {
      ...data,
      parentUnits: [{
        id: 'parents', generation: 1, father, mother,
        fatherParentUnits: [{
          id: 'paternal-grandparents', generation: 2, father: grandfather, mother: paternalGrandmother,
          fatherParentUnits: sharedParents,
        }],
        motherParentUnits: [{
          id: 'maternal-grandparents', generation: 2, father: otherGrandfather, mother: maternalGrandmother,
          fatherParentUnits: sharedParents,
        }],
      }],
    };

    render(<MemoryRouter><VerticalFamilyView data={sharedTree} dbId="example" /></MemoryRouter>);
    const toggleFor = (name: string) => {
      const link = screen.getByRole('link', { name: new RegExp(`^${name} `) });
      return within(link.parentElement!).getByRole('button');
    };
    const first = toggleFor(grandfather.name);
    const second = toggleFor(otherGrandfather.name);

    expect(screen.getAllByRole('link')).toHaveLength(7);
    fireEvent.click(first);
    fireEvent.click(second);
    expect(screen.getAllByRole('link')).toHaveLength(9);

    if (!closeLastFirst) {
      fireEvent.click(first);
      expect(first.title).toBe('Show ancestors');
      expect(screen.getAllByRole('link')).toHaveLength(9);
    }
    fireEvent.click(second);

    expect(screen.getAllByRole('link')).toHaveLength(7);
    expect(first.title).toBe('Show ancestors');
    expect(second.title).toBe('Show ancestors');
    fireEvent.click(first);
    expect(first.title).toBe('Hide ancestors');
    expect(screen.getByRole('link', { name: /^Great Grandfather/ })).toBeTruthy();
    expect(screen.getByRole('link', { name: /^Great Grandmother/ })).toBeTruthy();
  });

  it('keeps focus on the horizontal branch while loading and after its ancestors appear', () => {
    const pendingData: AncestryTreeResult = {
      ...data,
      parentUnits: [{ id: 'parents', generation: 1, father: { ...father, hasMoreAncestors: true } }],
    };
    const loadedData: AncestryTreeResult = {
      ...data,
      parentUnits: [{
        id: 'parents', generation: 1, father,
        fatherParentUnits: [{ id: 'grandparents', generation: 2, father: grandfather }],
      }],
    };
    const onExpand = vi.fn(async () => {});
    const view = (treeData: AncestryTreeResult, expandingNodes = new Set<string>()) => (
      <MemoryRouter>
        <HorizontalPedigreeView data={treeData} dbId="example" onExpand={onExpand} expandingNodes={expandingNodes} />
      </MemoryRouter>
    );
    const { rerender } = render(view(pendingData));
    const card = screen.getByRole('link', { name: /^Father/ });
    const loadButton = screen.getByRole('button', { name: 'Load ancestors' });
    loadButton.focus();
    fireEvent.click(loadButton);
    expect(onExpand).toHaveBeenCalledWith({ fatherId: father.id }, `expand_${father.id}`);

    rerender(view(pendingData, new Set([`expand_${father.id}`])));
    expect(document.activeElement).toBe(loadButton);
    fireEvent.click(loadButton);
    expect(onExpand).toHaveBeenCalledTimes(1);

    rerender(view(loadedData));
    expect(screen.getByRole('link', { name: /^Grandfather/ })).toBeTruthy();
    expect(document.activeElement).toBe(card);
  });

  it.each([
    ['vertical', VerticalFamilyView, '50%'],
    ['horizontal', HorizontalPedigreeView, '78%'],
  ] as const)('keeps focus on the same card during %s zoom', async (_name, View, initialZoom) => {
    vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect')
      .mockReturnValue(new DOMRect(0, 0, 800, 360));
    // Happy DOM does not calculate layout; model the same unscaled dimensions
    // used by the horizontal tree's reset calculation.
    vi.spyOn(HTMLElement.prototype, 'offsetWidth', 'get').mockReturnValue(800);
    vi.spyOn(HTMLElement.prototype, 'offsetHeight', 'get').mockReturnValue(360);
    render(<MemoryRouter><View data={data} dbId="example" /></MemoryRouter>);
    const zoomLabel = await screen.findByText(initialZoom);
    const card = screen.getByRole('link', { name: /^Father/ });
    const canvas = card.closest('.cursor-grab');
    if (!canvas) throw new Error('Expected the card to be inside the tree canvas');
    card.focus();
    fireEvent.wheel(canvas, { deltaY: -100 });

    expect(zoomLabel.textContent).not.toBe(initialZoom);
    expect(document.activeElement).toBe(card);
  });
});
