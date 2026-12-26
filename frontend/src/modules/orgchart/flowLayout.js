import dagre from '@dagrejs/dagre';

/**
 * Where the boxes go.
 *
 * React Flow draws a graph; it does not decide its shape. Dagre does the
 * layered placement — which column a node belongs in, and how to order each
 * column so the edges between them cross as little as possible. Ordering is the
 * part worth paying for: with six buses under two firms, the naive order puts
 * every firm's buses interleaved and the edges into a braid.
 *
 * Left to right, because that is how this reads. A school has a handful of
 * branches and each one is a short chain, so the graph is wide and shallow —
 * and a wide graph laid out top-down wastes the shape of a screen, which is
 * also wide. It is the direction the reference workflow uses for the same
 * reason.
 */

/** Node sizes, which dagre needs up front and the renderer has to honour. */
/**
 * Two sizes, not one per level.
 *
 * The root is bigger because it is the thing everything else hangs off. Every
 * other node is the same size whatever its depth: a graph that is opened five
 * levels deep would otherwise taper to something unreadable at the far end,
 * and depth is not what makes a node important — a child five levels in is a
 * child, not a footnote.
 */
export const SIZE = {
  root: { width: 272, height: 76 },
  node: { width: 262, height: 66 },
};

export const sizeFor = (depth) => (depth === 0 ? SIZE.root : SIZE.node);

/**
 * Place a graph.
 *
 * @param {Array} nodes React Flow nodes carrying `data.depth`
 * @param {Array} edges React Flow edges
 * @returns {{nodes: Array, edges: Array}} the same nodes, positioned
 */
export function layoutGraph(nodes, edges) {
  if (!nodes.length) return { nodes, edges };

  const graph = new dagre.graphlib.Graph();
  graph.setDefaultEdgeLabel(() => ({}));

  graph.setGraph({
    rankdir: 'LR',
    /*
     * Generous between columns, tight within one. The horizontal gap is where
     * the edges live and has to be readable; the vertical gap only separates
     * siblings, and a column of buses reads better as a list than as a scatter.
     */
    ranksep: 110,
    /*
     * Tight within a column. A column's height is what decides whether a
     * branch fits on screen once it is opened — a class of thirty puts thirty
     * boxes in one — and every pixel between them is multiplied by that count.
     */
    nodesep: 16,
    marginx: 40,
    marginy: 40,
  });

  for (const node of nodes) {
    /*
     * A fresh object per node, never the shared one from `SIZE`.
     *
     * `setNode` keeps the value by reference and `layout` writes the computed
     * `x`/`y` straight into it. Handing the same object to every node of a
     * depth makes them all alias one position — the graph lays out correctly
     * and then every sibling in a column renders on top of the last one.
     */
    graph.setNode(node.id, { ...sizeFor(node.data.depth) });
  }
  for (const edge of edges) {
    graph.setEdge(edge.source, edge.target);
  }

  dagre.layout(graph);

  return {
    edges,
    nodes: nodes.map((node) => {
      const placed = graph.node(node.id);
      const { width, height } = sizeFor(node.data.depth);

      return {
        ...node,
        // Dagre returns a centre; React Flow positions by the top-left corner.
        position: { x: placed.x - width / 2, y: placed.y - height / 2 },
        sourcePosition: 'right',
        targetPosition: 'left',
        /*
         * `width`/`height` as well as the style, and not only the style.
         * React Flow measures a node after it paints, and anything that needs
         * dimensions before that — the first `fitView`, and the minimap, which
         * draws rectangles rather than nodes — reads these instead. With only
         * a style the minimap has nothing to draw and comes out blank.
         */
        width,
        height,
        style: { width, height },
      };
    }),
  };
}
