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
 * `journeyToCharts` turns the second into nine charts of the first shape —
 * an overview of the stages, and one chart behind each of them — so there is
 * exactly one renderer, one layout, one set of node kinds, and one print
 * fallback.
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
  // The drill chip, and the line above it that says how much is behind it.
  if (node.drill) height += 30;
  if (node.drillLabel) height += 16;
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
 * The setup, as a chart you open rather than a chart you survey.
 *
 * One drawing with every stage, every click and every exception on it is
 * complete and unreadable: a hundred boxes, and no way to be sure which line
 * you were following. So the journey becomes nine small charts instead.
 *
 *   The overview  eight stage boxes in a line, start to finish. Each one is a
 *                 door: press it and that stage's own chart opens, press back
 *                 and you are where you were.
 *   A stage       a straight spine — open the screen, then the clicks in
 *                 order, then the test that says it is finished. Nothing
 *                 branches off the spine except the exceptions, which hang to
 *                 the side off the first box and are labelled as what they
 *                 are.
 *
 * Nothing is dropped. The same content is in both, one level down.
 *
 * @returns {{root: object, charts: object, order: Array}} the overview, each
 *   stage's chart by id, and the stage order
 */
export function journeyToCharts(journey) {
  const stages = journey.stages;
  const nodes = [];
  const edges = [];

  nodes.push({
    id: 'begin',
    kind: 'start',
    label: 'A school with nothing set up',
    detail: `${stages.length} stages, in this order. Press one to open it.`,
  });

  let previous = 'begin';
  const charts = {};
  const order = [];

  stages.forEach((stage, index) => {
    const id = `stage-${stage.id}`;
    order.push(stage.id);

    nodes.push({
      id,
      kind: 'stage',
      badge: `Stage ${index + 1} of ${stages.length}${stage.required ? '' : ' · optional'}`,
      label: stage.title,
      // The first sentence, not the whole reason. The overview is a line of
      // eight boxes somebody should be able to take in; the full why is on the
      // first box inside the stage, where there is room for it.
      detail: firstSentence(stage.why),
      // What makes the box a door. The renderer turns this into the press
      // target and the words that say it can be pressed.
      drill: stage.id,
      drillLabel: `${stage.steps.length} steps · ${stage.rules.length} things to know`,
    });

    edges.push({ from: previous, to: id });
    previous = id;

    charts[stage.id] = stageChart(stage, index, stages.length);
  });

  nodes.push({
    id: 'finish',
    kind: 'end',
    label: 'The buses run, and everybody sees their part of it',
    detail: 'The office watches the board, the crew work from their phone, the parents follow one bus.',
  });
  edges.push({ from: previous, to: 'finish' });

  return {
    order,
    charts,
    root: { id: 'root', title: 'From nothing to a day on the road', nodes, edges },
  };
}

/** The first sentence of a paragraph, for a box that cannot hold the rest. */
function firstSentence(text) {
  const end = text.indexOf('. ');
  return end === -1 ? text : text.slice(0, end + 1);
}

/**
 * One stage.
 *
 * The spine is the whole point: open the screen, do these in order, and here
 * is how you know you are finished. The exceptions are real and are kept, but
 * they hang off the first box on dashed arrows, so no reader can mistake one
 * for the next thing to do.
 */
function stageChart(stage, index, total) {
  const nodes = [];
  const edges = [];
  const open = `${stage.id}-open`;

  nodes.push({
    id: open,
    kind: 'start',
    label: stage.where?.label ?? stage.title,
    detail: stage.why,
    to: stage.where?.to,
    toLabel: stage.where?.label,
  });

  // The exceptions, to the side of the first box.
  stage.rules.forEach((rule, r) => {
    const id = `${stage.id}-rule-${r}`;
    if (rule.kind === 'must') {
      nodes.push({ id, kind: 'must', label: 'Compulsory', detail: rule.text });
      edges.push({ from: open, to: id, label: 'must', aside: true });
    } else {
      nodes.push({
        id,
        kind: 'whatif',
        label: rule.q,
        detail: rule.a,
        to: rule.to,
        toLabel: rule.toLabel,
      });
      edges.push({ from: open, to: id, label: 'what if', aside: true });
    }
  });

  if (stage.skip) {
    const id = `${stage.id}-skip`;
    nodes.push({ id, kind: 'blocked', label: 'If you skip this stage', detail: stage.skip });
    edges.push({ from: open, to: id, label: 'skipped', aside: true });
  }

  // The spine.
  let previous = open;
  stage.steps.forEach((step, k) => {
    const id = `${stage.id}-step-${k}`;
    nodes.push({
      id,
      kind: 'step',
      badge: `Step ${k + 1}`,
      label: step.label,
      detail: step.detail,
      to: step.to,
      toLabel: step.toLabel,
    });
    edges.push({ from: previous, to: id });
    previous = id;
  });

  const done = `${stage.id}-done`;
  nodes.push({ id: done, kind: 'done', label: 'Finished when', detail: stage.done });
  edges.push({ from: previous, to: done });

  return {
    id: stage.id,
    title: stage.title,
    badge: `Stage ${index + 1} of ${total}`,
    parent: 'root',
    nodes,
    edges,
  };
}

/* ------------------------------------------------------------------ *
 * Layout
 * ------------------------------------------------------------------ */

/**
 * Place a chart.
 *
 * Two placements, not one, and the split is the whole readability of a stage:
 *
 *   **The spine** — the first box, the clicks in order, the finishing test —
 *   is laid out by dagre, top to bottom, because a procedure is read
 *   downwards.
 *
 *   **The exceptions** are placed by hand, in a column to the right of the
 *   spine, joined by dashed arrows from their own box's right edge. Handed to
 *   dagre they become a rank of their own and push the second step a screen
 *   and a half down: open a stage and you see five things you might never need
 *   and none of the things you came for. A column to one side says what they
 *   are by where they are.
 *
 * @param {object} flow a flow definition, authored or built by `journeyToCharts`
 * @returns {{nodes: Array, edges: Array}} React Flow's two lists, positioned
 */
export function toGraph(flow) {
  if (!flow?.nodes?.length) return { nodes: [], edges: [] };

  const defs = flow.nodes;
  const links = flow.edges ?? deriveEdges(defs);
  const known = new Set(defs.map((n) => n.id));
  const real = links.filter((link) => known.has(link.from) && known.has(link.to));

  /** Boxes reached only by a dashed arrow: not steps, and not in the spine. */
  const aside = new Set(real.filter((link) => link.aside).map((link) => link.to));

  const sizes = new Map();
  for (const def of defs) sizes.set(def.id, measure(def));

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

  for (const def of defs) {
    if (aside.has(def.id)) continue;
    // A fresh object per node: dagre writes the computed position into the
    // value it was handed, so a shared one makes every node of a size alias
    // the same point and stack on top of itself.
    graph.setNode(def.id, { ...sizes.get(def.id) });
  }
  for (const link of real) {
    if (aside.has(link.to) || aside.has(link.from)) continue;
    graph.setEdge(link.from, link.to);
  }

  dagre.layout(graph);

  /** Top-left corners, by id. Dagre returns centres. */
  const places = new Map();
  let spineRight = 0;

  for (const def of defs) {
    if (aside.has(def.id)) continue;
    const placed = graph.node(def.id);
    const { width, height } = sizes.get(def.id);
    const x = placed.x - width / 2;
    places.set(def.id, { x, y: placed.y - height / 2 });
    spineRight = Math.max(spineRight, x + width);
  }

  /*
   * The exceptions, stacked in their own column beside the spine. Each starts
   * level with the box it hangs off and the next one goes below it, so two
   * stages' worth never land on each other.
   */
  const column = spineRight + 96;
  const nextFree = new Map();

  for (const link of real.filter((l) => aside.has(l.to))) {
    const parent = places.get(link.from);
    const { height } = sizes.get(link.to);
    const from = parent?.y ?? 0;
    const y = Math.max(from, nextFree.get(link.from) ?? from);
    places.set(link.to, { x: column, y });
    nextFree.set(link.from, y + height + 24);
  }

  const nodes = defs.map((def) => {
    const { width, height } = sizes.get(def.id);
    const place = places.get(def.id) ?? { x: column, y: 0 };

    return {
      id: def.id,
      type: 'manual',
      data: def,
      position: place,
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
    // An exception leaves its box sideways and arrives sideways; a step leaves
    // the bottom and arrives at the top. The handles are what make the dashed
    // arrows read as "off to one side" rather than as part of the sequence.
    sourceHandle: link.aside ? 'side' : 'down',
    targetHandle: link.aside ? 'side' : 'down',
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
