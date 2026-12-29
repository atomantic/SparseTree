import { expect, it } from 'vitest';
import { descendants, tidyTree } from '../../../client/src/lib/tidyTree';
import fixtures from '../../__fixtures__/tidy-tree-positions.json';

interface FixtureNode {
  id: string;
  children?: FixtureNode[];
}

// Coordinates generated once with d3-hierarchy 3.1.3 (nodeSize [180, 220]).
it.each(fixtures)('matches the recorded layout for $name', ({ data, positions }) => {
  const original: FixtureNode = data;
  const root = tidyTree(
    original,
    node => node.children,
    (a, b) => a.id.localeCompare(b.id),
    { nodeSize: [180, 220], separation: (a, b) => a.parent === b.parent ? 1.2 : 1.8 },
  );
  expect(descendants(root).map(({ data, x, y }) => [data.id, +x.toFixed(6), y])).toEqual(positions);
});
