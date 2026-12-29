/*
 * Buchheim's tidy tree layout adapted from d3-hierarchy.
 * Copyright 2010-2026 Mike Bostock
 *
 * Permission to use, copy, modify, and/or distribute this software for any purpose
 * with or without fee is hereby granted, provided that the above copyright notice
 * and this permission notice appear in all copies.
 *
 * THE SOFTWARE IS PROVIDED "AS IS" AND THE AUTHOR DISCLAIMS ALL WARRANTIES WITH
 * REGARD TO THIS SOFTWARE INCLUDING ALL IMPLIED WARRANTIES OF MERCHANTABILITY AND
 * FITNESS. IN NO EVENT SHALL THE AUTHOR BE LIABLE FOR ANY SPECIAL, DIRECT,
 * INDIRECT, OR CONSEQUENTIAL DAMAGES OR ANY DAMAGES WHATSOEVER RESULTING FROM LOSS
 * OF USE, DATA OR PROFITS, WHETHER IN AN ACTION OF CONTRACT, NEGLIGENCE OR OTHER
 * TORTIOUS ACTION, ARISING OUT OF OR IN CONNECTION WITH THE USE OR PERFORMANCE OF
 * THIS SOFTWARE.
 */

export interface LayoutNode<T> {
  data: T;
  parent: LayoutNode<T> | null;
  children: LayoutNode<T>[];
  depth: number;
  x: number;
  y: number;
}

interface Work<T> {
  node: LayoutNode<T>;
  parent: Work<T> | null;
  children: Work<T>[];
  index: number;
  prelim: number;
  modifier: number;
  change: number;
  shift: number;
  thread: Work<T> | null;
  ancestor: Work<T> | null;
  defaultAncestor: Work<T> | null;
}

interface LayoutOptions<T> {
  nodeSize: [number, number];
  separation: (a: LayoutNode<T>, b: LayoutNode<T>) => number;
}

export function descendants<T>(root: LayoutNode<T>): LayoutNode<T>[] {
  const nodes = [root];
  for (let i = 0; i < nodes.length; i++) {
    for (const child of nodes[i].children) nodes.push(child);
  }
  return nodes;
}

function workNode<T>(data: T, parent: Work<T> | null, index: number): Work<T> {
  return {
    node: {
      data,
      parent: parent?.node ?? null,
      children: [],
      depth: parent ? parent.node.depth + 1 : 0,
      x: 0,
      y: 0,
    },
    parent,
    children: [],
    index,
    prelim: 0,
    modifier: 0,
    change: 0,
    shift: 0,
    thread: null,
    ancestor: null,
    defaultAncestor: null,
  };
}

function nextLeft<T>(node: Work<T>): Work<T> | null {
  return node.children[0] ?? node.thread;
}

function nextRight<T>(node: Work<T>): Work<T> | null {
  return node.children.at(-1) ?? node.thread;
}

/** Shift the current subtree until its left contour clears the previous subtree. */
function apportion<T>(
  current: Work<T>,
  previous: Work<T>,
  firstSibling: Work<T>,
  defaultAncestor: Work<T>,
  separation: LayoutOptions<T>['separation'],
): Work<T> {
  let insideRight = current;
  let outsideRight = current;
  let insideLeft = previous;
  let outsideLeft = firstSibling;
  let insideRightSum = insideRight.modifier;
  let outsideRightSum = outsideRight.modifier;
  let insideLeftSum = insideLeft.modifier;
  let outsideLeftSum = outsideLeft.modifier;

  let left = nextRight(insideLeft);
  let right = nextLeft(insideRight);
  while (left && right) {
    insideLeft = left;
    insideRight = right;
    // The outer contours are at least as deep as the inner contours.
    outsideLeft = nextLeft(outsideLeft)!;
    outsideRight = nextRight(outsideRight)!;
    outsideRight.ancestor = current;

    const shift = insideLeft.prelim + insideLeftSum - insideRight.prelim - insideRightSum
      + separation(insideLeft.node, insideRight.node);
    if (shift > 0) {
      const ancestor = insideLeft.ancestor ?? insideLeft;
      const from = ancestor.parent === current.parent ? ancestor : defaultAncestor;
      const change = shift / (current.index - from.index);
      current.change -= change;
      current.shift += shift;
      from.change += change;
      current.prelim += shift;
      current.modifier += shift;
      insideRightSum += shift;
      outsideRightSum += shift;
    }
    insideLeftSum += insideLeft.modifier;
    insideRightSum += insideRight.modifier;
    outsideLeftSum += outsideLeft.modifier;
    outsideRightSum += outsideRight.modifier;
    left = nextRight(insideLeft);
    right = nextLeft(insideRight);
  }
  if (left && !nextRight(outsideRight)) {
    outsideRight.thread = left;
    outsideRight.modifier += insideLeftSum - outsideRightSum;
  }
  if (right && !nextLeft(outsideLeft)) {
    outsideLeft.thread = right;
    outsideLeft.modifier += insideRightSum - outsideLeftSum;
    return current;
  }
  return defaultAncestor;
}

function firstWalk<T>(current: Work<T>, separation: LayoutOptions<T>['separation']) {
  const siblings = current.parent?.children ?? [];
  const previous = siblings[current.index - 1];
  const first = current.children[0];
  const last = current.children.at(-1);
  let midpoint = 0;
  if (first && last) {
    let change = 0;
    let shift = 0;
    for (let i = current.children.length - 1; i >= 0; i--) {
      const child = current.children[i];
      child.prelim += shift;
      child.modifier += shift;
      change += child.change;
      shift += child.shift + change;
    }
    midpoint = (first.prelim + last.prelim) / 2;
  }

  current.prelim = previous ? previous.prelim + separation(current.node, previous.node) : midpoint;
  if (first && previous) current.modifier = current.prelim - midpoint;
  if (current.parent && previous) {
    current.parent.defaultAncestor = apportion(
      current, previous, siblings[0], current.parent.defaultAncestor ?? siblings[0], separation,
    );
  }
}

/** Lay out sorted children with a fixed unit size and a caller-defined gap. */
export function tidyTree<T>(
  data: T,
  childrenOf: (data: T) => readonly T[] | undefined,
  compare: (a: T, b: T) => number,
  { nodeSize: [dx, dy], separation }: LayoutOptions<T>,
): LayoutNode<T> {
  const root = workNode(data, null, 0);
  const stack = [root];
  const reversePostorder: Work<T>[] = [];
  while (stack.length) {
    const current = stack.pop()!;
    reversePostorder.push(current);
    const sorted = [...(childrenOf(current.node.data) ?? [])].sort(compare);
    current.children = sorted.map((child, index) => workNode(child, current, index));
    current.node.children = current.children.map(child => child.node);
    for (const child of current.children) stack.push(child);
  }

  // Position children before their parents, visiting siblings left to right.
  for (let i = reversePostorder.length - 1; i >= 0; i--) {
    firstWalk(reversePostorder[i], separation);
  }

  // Accumulate ancestor modifiers top-down, putting the root at x = 0.
  for (const current of reversePostorder) {
    const offset = current.parent?.modifier ?? -root.prelim;
    current.node.x = (current.prelim + offset) * dx;
    current.node.y = current.node.depth * dy;
    current.modifier += offset;
  }
  return root.node;
}
