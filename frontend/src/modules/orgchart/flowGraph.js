/**
 * Turning the organisation tree into the graph that is actually drawn.
 *
 * The server sends a whole school as one nested tree. Drawing all of it is what
 * the first version of this screen did, and a real school ran to several
 * thousand pixels — past about forty rows a tree stops being a picture and
 * becomes a document.
 *
 * So the canvas draws what has been **opened**, and nothing else. It starts at
 * the school with its branches beside it, and opening a node adds that node's
 * children to the same graph, in place. Nothing is replaced and there is
 * nowhere to come back from: the shape you have built up stays on screen, and
 * what you opened last is simply the newest part of it.
 *
 * That is the difference from a drill-down, and it is the whole point. A
 * drill-down answers "what is inside this?" by throwing everything else away,
 * so seeing a bus in the context of the firm that runs it means navigating
 * twice. Opening in place answers the same question without taking the context
 * away.
 */

/**
 * The keys a graph starts with open.
 *
 * Just the root: the school and the half-dozen things directly under it, which
 * is the overall shape and fits on a screen without being zoomed away to
 * nothing. Everything below that is opened on purpose.
 */
export const initialExpanded = (root) => (root ? new Set([root.key]) : new Set());

/**
 * Find a node by key, anywhere in the tree.
 *
 * Nodes are referred to by key rather than held, because the tree is refetched
 * after every save and a held node would be a stale copy of a record somebody
 * has just edited.
 */
export function findNode(root, key) {
  if (!root) return null;
  if (root.key === key) return root;

  for (const child of root.children ?? []) {
    const hit = findNode(child, key);
    if (hit) return hit;
  }

  return null;
}

/**
 * The nodes from the root down to a key, that one last.
 *
 * Used by the drawer to say where a node sits, and to give an action the
 * ancestor it really edits — "change the crew" is raised on a driver and edits
 * the bus above it. Rebuilt from the tree each time rather than tracked, so it
 * cannot disagree with the tree after a refresh.
 */
export function trailTo(root, key, trail = []) {
  if (!root) return [];

  const here = [...trail, root];
  if (root.key === key) return here;

  for (const child of root.children ?? []) {
    const hit = trailTo(child, key, here);
    if (hit.length) return hit;
  }

  return [];
}

/** Can this node be opened — does it have children, here or on the server? */
export const canOpen = (node) => Boolean(node?.children?.length > 0 || node?.hasChildren);

/**
 * Build the React Flow graph for a set of opened nodes.
 *
 * Returns nodes with no positions — `flowLayout` places them. Keeping the shape
 * of the graph and the geometry of it apart means either can be reasoned about,
 * or replaced, without the other.
 *
 * @param {object} root the tree from the server, with fetched branches grafted on
 * @param {Set<string>} expanded keys whose children are drawn
 * @param {Set<string>} pending keys whose children are being fetched
 */
export function buildGraph(root, expanded = new Set(), pending = new Set()) {
  if (!root) return { nodes: [], edges: [] };

  const nodes = [];
  const edges = [];

  const walk = (node, depth, parentId) => {
    const id = node.key;
    const open = expanded.has(id);

    nodes.push({
      id,
      type: 'org',
      position: { x: 0, y: 0 },
      data: {
        node,
        depth,
        canOpen: canOpen(node),
        open,
        loading: pending.has(id),
      },
    });

    if (parentId) {
      edges.push({
        id: `${parentId}->${id}`,
        source: parentId,
        target: id,
        type: 'smoothstep',
        style: { strokeWidth: 1.5, opacity: 0.75 },
      });
    }

    // Only what has been opened. A closed node keeps its branch to itself.
    if (open) {
      for (const child of node.children ?? []) walk(child, depth + 1, id);
    }
  };

  walk(root, 0, null);
  return { nodes, edges };
}

/**
 * The keys of a node and its children — what to bring into view after opening.
 *
 * Framing the new branch *with the node it came out of* rather than on its own
 * is what keeps the context: you see what you opened and the thing you opened
 * it from, so the canvas has visibly grown rather than visibly changed.
 */
export function branchKeys(node) {
  if (!node) return [];
  return [node.key, ...(node.children ?? []).map((child) => child.key)];
}

/**
 * Close a node, and everything that was open inside it.
 *
 * Without the descendants, reopening a node silently restores a whole tree of
 * branches somebody closed one at a time — closing and opening would not be
 * each other's opposite.
 */
export function collapseFrom(node, expanded) {
  const next = new Set(expanded);

  const shut = (current) => {
    next.delete(current.key);
    for (const child of current.children ?? []) shut(child);
  };

  shut(node);
  return next;
}
