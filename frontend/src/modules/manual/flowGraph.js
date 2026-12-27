import dagre from '@dagrejs/dagre';

/**
 * The manual's charts, as a graph.
 *
 * A flow is authored as a list of nodes in reading order — that is how the
 * content file stays editable by somebody who is not drawing a diagram. This
 * turns that list into the thing a reader recognises as a flowchart: boxes,
 * diamonds, labelled arrows, placed by dagre top to bottom.
 *
 * Two shapes come in here and one goes out:
 *
 *   `flow`     { title, nodes[], edges? }  — the nine ordinary charts.
 *   `journey`  the eight setup stages, with their steps, their compulsory
 *              rules and their "what if" cases.
 *
 * `journeyToFlow` folds the second into the first, so there is exactly one
 * renderer, one layout, one set of node kinds, and one print fallback.
 */

/* ------------------------------------------------------------------ *
 * Sizes
 *
 * Dagre needs a width and a height before anything paints, and the renderer
 * has to honour whatever it was told, or the boxes overlap. Text is measured
 * by counting characters, which is crude and is enough: every node is short,
 * and the cost of guessing a line too few is a box that reads tight rather
 * than a chart that is wrong.
 * ------------------------------------------------------------------ */

const WIDTH = { stage: 280, decision: 268, whatif: 268, default: 236 };

export const isDiamond = (kind) => kind === 'decision' || kind === 'whatif';

const widthFor = (kind) => WIDTH[kind] ?? WIDTH.default;

const lines = (text, usable, perChar) =>
  Math.max(1, Math.ceil(text.length / Math.max(6, Math.floor(usable / perChar))));

/** The box a node needs, before it exists. */
export function measure(node) {
  const width = widthFor(node.kind);
  const diamond = isDiamond(node.kind);
  // A diamond only offers its middle band to text, so the usable width is
  // roughly half, and the height has to grow to compensate.
  const usable = diamond ? width * 0.54 : width - 28;

  // Generous on purpose. A box an estimate makes too short clips its own last
  // line — and the line it clips is the link into the screen the box is about,
  // because that is what sits at the bottom.
  let height = 38;
  if (node.badge) height += 14;
  height += lines(node.label, usable, 6.2) * 18;
  if (node.detail) height += lines(node.detail, usable, 5.1) * 15 + 4;
  if (node.to) height += 24;
  if (diamond) height = Math.max(132, height * 1.85);

  return { width, height: Math.max(58, Math.round(height)) };
}

/* ------------------------------------------------------------------ *
 * Edges
 * ------------------------------------------------------------------ */

/**
 * The arrows, where the content did not draw them.
 *
 * The rule the nine charts are written to: a chart is one spine with short
 * side branches. A `decision` points at the node each answer leads to. A node
 * drawn `indent` is a side branch of exactly one box, and rejoins at the next
 * node that is not indented. Everything else simply points at what follows.
 *
 * Deriving this rather than authoring it is what keeps the chart and the
 * reading order the same thing: there is no second list to forget to update.
 */
export function deriveEdges(nodes) {
  const edges = [];
  const rejoin = (from) => nodes.slice(from + 1).find((n) => !n.indent);

  nodes.forEach((node, i) => {
    if (node.kind === 'decision') {
      for (const branch of node.branches ?? []) {
        edges.push({ from: node.id, to: branch.goto, label: branch.label });
      }
      return;
    }

    const next = rejoin(i);
    if (next) edges.push({ from: node.id, to: next.id });
  });

  return edges;
}

/* ------------------------------------------------------------------ *
 * The journey, as a chart
 * ------------------------------------------------------------------ */

/**
 * Eight stages into one chart.
 *
 * The spine is: the stage, its clicks in order, the test that tells you it is
 * finished, then the next stage. Hanging off each stage, as side branches:
 * what is compulsory, the "what if" questions, and what breaks if the stage is
 * skipped. They hang off rather than sit in the spine because they are not
 * steps — reading the spine alone is still the shortest correct path.
 */
export function journeyToFlow(journey) {
  const nodes = [];
  const edges = [];
  const stages = journey.stages;

  nodes.push({
    id: 'begin',
    kind: 'start',
    label: 'A school with nothing set up',
    detail: 'Eight stages, in this order. Nothing below works until the one above it is done.',
  });
  edges.push({ from: 'begin', to: 'stage-0' });

  stages.forEach((stage, index) => {
    const sid = `stage-${index}`;

    nodes.push({
      id: sid,
      kind: 'stage',
      badge: `Stage ${index + 1}${stage.required ? '' : ' · optional'}`,
      label: stage.title,
      detail: stage.why,
      to: stage.where?.to,
      toLabel: stage.where?.label,
    });

    /*
     * Side branches first in the list, steps after.
     *
     * The drawn chart does not care in what order the nodes arrive — their
     * places come from the edges. The printed copy is this list read top to
     * bottom, and there the rules belong with the stage they qualify, not
     * stranded after the test that closes it.
     */
    stage.rules.forEach((rule, r) => {
      const id = `${sid}-rule-${r}`;
      if (rule.kind === 'must') {
        nodes.push({ id, kind: 'must', label: 'Compulsory', detail: rule.text });
        edges.push({ from: sid, to: id, label: 'must', aside: true });
      } else {
        nodes.push({
          id,
          kind: 'whatif',
          label: rule.q,
          detail: rule.a,
          to: rule.to,
          toLabel: rule.toLabel,
        });
        edges.push({ from: sid, to: id, label: 'what if', aside: true });
      }
    });

    if (stage.skip) {
      const id = `${sid}-skip`;
      nodes.push({ id, kind: 'blocked', label: 'If you skip this stage', detail: stage.skip });
      edges.push({ from: sid, to: id, label: 'skipped', aside: true });
    }

    // The clicks, in order.
    let previous = sid;
    stage.steps.forEach((step, k) => {
      const id = `${sid}-step-${k}`;
      nodes.push({
        id,
        kind: 'step',
        badge: `${k + 1}`,
        label: step.label,
        detail: step.detail,
        to: step.to,
        toLabel: step.toLabel,
      });
      edges.push({ from: previous, to: id });
      previous = id;
    });

    // How you know you are finished — the part normally missing, and the only
    // thing that tells a reader whether to move on.
    const doneId = `${sid}-done`;
    nodes.push({ id: doneId, kind: 'done', label: 'Finished when', detail: stage.done });
    edges.push({ from: previous, to: doneId });

    const nextId = index === stages.length - 1 ? 'finish' : `stage-${index + 1}`;
    edges.push({ from: doneId, to: nextId });
  });

  nodes.push({
    id: 'finish',
    kind: 'end',
    label: 'The buses run, and everybody sees their part of it',
    detail: 'The office watches the board, the crew work from their phone, the parents follow one bus.',
  });

  return { title: 'From nothing to a day on the road', nodes, edges };
}

/* ------------------------------------------------------------------ *
 * Layout
 * ------------------------------------------------------------------ */

/**
 * Place a chart.
 *
 * Top to bottom, because a procedure is read downwards and because the side
 * branches then sit beside the step they belong to, which is where a reader
 * looks for them.
 *
 * @param {object} flow a flow definition, or one produced by `journeyToFlow`
 * @returns {{nodes: Array, edges: Array}} React Flow's two lists, positioned
 */
export function toGraph(flow) {
  if (!flow?.nodes?.length) return { nodes: [], edges: [] };

  const defs = flow.nodes;
  const links = flow.edges ?? deriveEdges(defs);
  const known = new Set(defs.map((n) => n.id));
  const real = links.filter((link) => known.has(link.from) && known.has(link.to));

  const graph = new dagre.graphlib.Graph();
  graph.setDefaultEdgeLabel(() => ({}));
  graph.setGraph({
    rankdir: 'TB',
    ranksep: 54,
    nodesep: 26,
    edgesep: 18,
    marginx: 28,
    marginy: 28,
  });

  const sizes = new Map();
  for (const def of defs) {
    // A fresh object per node: dagre writes the computed position into the
    // value it was handed, so a shared one makes every node of a size alias
    // the same point and stack on top of itself.
    const size = measure(def);
    sizes.set(def.id, size);
    graph.setNode(def.id, { ...size });
  }
  for (const link of real) graph.setEdge(link.from, link.to);

  dagre.layout(graph);

  const nodes = defs.map((def) => {
    const placed = graph.node(def.id);
    const { width, height } = sizes.get(def.id);

    return {
      id: def.id,
      type: 'manual',
      data: def,
      // Dagre returns a centre; React Flow positions by the top-left corner.
      position: { x: placed.x - width / 2, y: placed.y - height / 2 },
      sourcePosition: 'bottom',
      targetPosition: 'top',
      draggable: false,
      connectable: false,
      width,
      height,
      style: { width, height },
    };
  });

  const edges = real.map((link, i) => ({
    id: `${link.from}->${link.to}-${i}`,
    source: link.from,
    target: link.to,
    label: link.label,
    type: 'smoothstep',
    // Mid grey, deliberately the same in both themes: a marker is filled, not
    // stroked, so it cannot inherit the stylesheet's light/dark edge colour.
    markerEnd: { type: 'arrowclosed', width: 16, height: 16, color: '#9ca3af' },
    className: link.aside ? 'manual-edge-aside' : 'manual-edge',
    labelShowBg: true,
  }));

  return { nodes, edges };
}
