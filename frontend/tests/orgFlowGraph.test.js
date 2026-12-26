/**
 * What the organisation canvas draws, and what it leaves closed.
 *
 * Worth testing because the failures here are quiet. If a closed node draws its
 * children anyway, a school renders its whole tree on first paint and the
 * canvas is the scrolling document it replaced. If closing a node leaves its
 * descendants in the open set, reopening it silently restores a tree of
 * branches somebody shut one at a time — closing stops being the opposite of
 * opening, which nobody reports as a bug and everybody finds confusing.
 *
 * The layout itself is tested in a browser (`npm run drive:org`), because what
 * matters there is that every node lands somewhere of its own, and that is a
 * property of dagre rather than of this.
 */
import { describe, it, expect } from 'vitest';

import {
  branchKeys,
  buildGraph,
  canOpen,
  collapseFrom,
  findNode,
  initialExpanded,
  trailTo,
} from '../src/modules/orgchart/flowGraph.js';

/** A node in the shape the server sends. */
const node = (key, label, children = [], extra = {}) => ({
  key,
  label,
  kind: 'BUS',
  caption: null,
  count: null,
  status: null,
  href: null,
  actOn: null,
  ref: null,
  total: null,
  hasChildren: children.length > 0,
  loaded: true,
  children,
  ...extra,
});

const school = node('SCHOOL', 'School', [
  node('C1', 'Contractor one', [
    node('BUS1', 'BUS-001', [node('DRV', 'Driver'), node('CRT', 'Caretaker')]),
    node('BUS2', 'BUS-002'),
  ]),
  node('C2', 'Contractor two', [node('BUS3', 'BUS-003')]),
]);

const ids = (graph) => graph.nodes.map((n) => n.id);
const open = (...keys) => new Set(keys);

describe('what the canvas starts with', () => {
  it('opens the root and nothing else', () => {
    const graph = buildGraph(school, initialExpanded(school));

    // The school and the firms under it — the overall shape, and no deeper.
    expect(ids(graph)).toEqual(['SCHOOL', 'C1', 'C2']);
  });

  it('draws nothing at all rather than throwing on an empty tree', () => {
    expect(buildGraph(null)).toEqual({ nodes: [], edges: [] });
    expect(initialExpanded(null).size).toBe(0);
  });
});

describe('opening a branch adds to the canvas rather than replacing it', () => {
  it('keeps everything already drawn', () => {
    const graph = buildGraph(school, open('SCHOOL', 'C1'));

    // The other firm is still there — opening one did not navigate away.
    expect(ids(graph)).toContain('C2');
    expect(ids(graph)).toContain('SCHOOL');
    expect(ids(graph)).toEqual(['SCHOOL', 'C1', 'BUS1', 'BUS2', 'C2']);
  });

  it('draws a branch under a node however deep it is', () => {
    const graph = buildGraph(school, open('SCHOOL', 'C1', 'BUS1'));

    expect(ids(graph)).toEqual(['SCHOOL', 'C1', 'BUS1', 'DRV', 'CRT', 'BUS2', 'C2']);
  });

  it('does not draw the children of a node that is closed', () => {
    const graph = buildGraph(school, open('SCHOOL', 'C1'));
    expect(ids(graph)).not.toContain('DRV');
  });

  it('cannot draw a branch whose parent is closed', () => {
    // An open key below a closed one is unreachable, not a second root.
    const graph = buildGraph(school, open('SCHOOL', 'BUS1'));
    expect(ids(graph)).toEqual(['SCHOOL', 'C1', 'C2']);
  });

  it('marks which nodes are open, so the chevron can point the right way', () => {
    const graph = buildGraph(school, open('SCHOOL', 'C1'));
    const at = (id) => graph.nodes.find((n) => n.id === id).data;

    expect(at('C1').open).toBe(true);
    expect(at('C2').open).toBe(false);
  });
});

describe('closing a branch', () => {
  it('takes its descendants with it', () => {
    const expanded = open('SCHOOL', 'C1', 'BUS1');
    const after = collapseFrom(findNode(school, 'C1'), expanded);

    /*
     * `BUS1` goes too. Leaving it would mean reopening `C1` silently restored
     * a branch that had been closed, so closing would not be the opposite of
     * opening.
     */
    expect([...after]).toEqual(['SCHOOL']);
  });

  it('leaves branches outside it alone', () => {
    const expanded = open('SCHOOL', 'C1', 'C2');
    const after = collapseFrom(findNode(school, 'C1'), expanded);

    expect(after.has('C2')).toBe(true);
    expect(after.has('C1')).toBe(false);
  });

  it('does not mutate the set it was given', () => {
    const expanded = open('SCHOOL', 'C1');
    collapseFrom(findNode(school, 'C1'), expanded);

    expect(expanded.has('C1')).toBe(true);
  });
});

describe('what can be opened', () => {
  it('offers a node with children', () => {
    expect(canOpen(findNode(school, 'C1'))).toBe(true);
  });

  it('offers a branch the server has not sent yet', () => {
    const lazy = node('G', 'Group', [], { hasChildren: true, loaded: false, ref: { group: 'X', id: 'Y' } });
    expect(canOpen(lazy)).toBe(true);
  });

  it('does not offer a leaf', () => {
    expect(canOpen(findNode(school, 'BUS2'))).toBe(false);
    expect(canOpen(null)).toBe(false);
  });

  it('marks a node whose branch is in flight', () => {
    const graph = buildGraph(school, initialExpanded(school), open('C1'));
    const at = (id) => graph.nodes.find((n) => n.id === id).data;

    expect(at('C1').loading).toBe(true);
    expect(at('C2').loading).toBe(false);
  });
});

describe('edges', () => {
  it('joins every drawn node to its parent, and nothing else', () => {
    const graph = buildGraph(school, open('SCHOOL', 'C1', 'BUS1'));

    // One per node but the root, so the picture is a tree and not a soup.
    expect(graph.edges).toHaveLength(graph.nodes.length - 1);
    for (const edge of graph.edges) {
      expect(ids(graph)).toContain(edge.source);
      expect(ids(graph)).toContain(edge.target);
    }
  });

  it('draws no edge to a node that is not on the canvas', () => {
    const graph = buildGraph(school, open('SCHOOL'));
    expect(graph.edges.map((e) => e.target)).toEqual(['C1', 'C2']);
  });
});

describe('what to bring into view after opening', () => {
  it('frames the node together with its new children', () => {
    // With the parent, not just the children: the canvas should read as having
    // grown, which means seeing the thing it grew out of.
    expect(branchKeys(findNode(school, 'BUS1'))).toEqual(['BUS1', 'DRV', 'CRT']);
  });

  it('frames a leaf as itself', () => {
    expect(branchKeys(findNode(school, 'BUS2'))).toEqual(['BUS2']);
    expect(branchKeys(null)).toEqual([]);
  });
});

describe('finding a way around', () => {
  it('finds a node anywhere in the tree', () => {
    expect(findNode(school, 'DRV').label).toBe('Driver');
    expect(findNode(school, 'nope')).toBeNull();
  });

  it('gives the trail from the root, the node last', () => {
    expect(trailTo(school, 'DRV').map((n) => n.key)).toEqual(['SCHOOL', 'C1', 'BUS1', 'DRV']);
  });

  it('gives just the root when that is the node', () => {
    expect(trailTo(school, 'SCHOOL').map((n) => n.key)).toEqual(['SCHOOL']);
  });

  it('gives nothing for a branch that is no longer there', () => {
    // What a refetch after a deletion looks like: the drawer simply stops
    // claiming a path rather than pointing at a record that has gone.
    expect(trailTo(school, 'deleted')).toEqual([]);
  });
});
