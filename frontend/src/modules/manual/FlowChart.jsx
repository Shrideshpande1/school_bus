import { useCallback, useMemo, useRef, useState } from 'react';
import {
  Background,
  BackgroundVariant,
  Panel,
  ReactFlow,
  ReactFlowProvider,
  useReactFlow,
} from '@xyflow/react';
import '@xyflow/react/dist/style.css';
import clsx from 'clsx';
import {
  ArrowLeft,
  ArrowRight,
  Maximize2,
  Minimize2,
  Minus,
  Plus,
  Scan,
} from 'lucide-react';

import { journeyToCharts, toGraph } from './flowGraph.js';
import { ManualNode } from './ManualNode.jsx';
import { LEGEND, LEGEND_SWATCH } from './legend.js';
import { FlowList } from './FlowList.jsx';

/**
 * The manual's flowcharts.
 *
 * Boxes, diamonds and labelled arrows on a canvas, placed by dagre. The
 * content is authored as an ordered list of nodes in `manualContent.js`;
 * nobody draws a diagram by hand here, and the arrows are derived from the
 * order, so the drawing cannot drift away from the words.
 *
 * Three things are deliberate:
 *
 *   **The setup chart is opened, not surveyed.** Every stage, click and
 *   exception on one drawing is a hundred boxes — complete, and impossible to
 *   follow without losing your place. So the first question is nine small
 *   charts: eight stage boxes in a line, and pressing one opens that stage's
 *   own chart. Back returns to the line, in the same place.
 *
 *   **A stage's spine is straight.** Open the screen, the clicks in order,
 *   then how you know you are finished. The exceptions hang off the first box
 *   on dashed arrows, so nothing beside the spine can be mistaken for the next
 *   thing to do.
 *
 *   **The canvas is not what prints.** React Flow draws into a transformed,
 *   scrollable surface; on paper that is a cropped rectangle. The same
 *   definitions are rendered again as plain lists, hidden on screen, and the
 *   printed copy carries every chart — the overview and all eight stages.
 */

const NODE_TYPES = { manual: ManualNode };

export function FlowChart({
  flow,
  journey,
  className,
  active = true,
  height = 'h-[30rem] sm:h-[38rem]',
}) {
  /** The journey's charts: the overview, and one per stage. */
  const book = useMemo(() => (journey ? journeyToCharts(journey) : null), [journey]);
  /** Which stage is open. Empty is the overview. */
  const [trail, setTrail] = useState([]);
  const [full, setFull] = useState(false);
  /** The framed canvas, so the opening view can be measured against it. */
  const frame = useRef(null);

  const openId = trail[trail.length - 1] ?? null;
  const definition = book ? (openId ? book.charts[openId] : book.root) : flow;

  const drill = useCallback((id) => setTrail((current) => [...current, id]), []);
  const back = useCallback(() => setTrail((current) => current.slice(0, -1)), []);
  /** Sideways between stages, without going up and back down. */
  const step = useCallback(
    (by) => {
      if (!book || !openId) return;
      const at = book.order.indexOf(openId);
      const next = book.order[at + by];
      if (next) setTrail((current) => [...current.slice(0, -1), next]);
    },
    [book, openId],
  );

  const graph = useMemo(() => toGraph(definition), [definition]);

  const nodes = useMemo(
    () =>
      graph.nodes.map((node) =>
        node.data.drill ? { ...node, data: { ...node.data, onDrill: drill } } : node,
      ),
    [graph.nodes, drill],
  );

  if (!nodes.length) return null;

  const at = book && openId ? book.order.indexOf(openId) : -1;

  /*
   * Mounted only while its question is open.
   *
   * The ten answers stay in the document whether or not they are open — that
   * is what lets `beforeprint` reveal them and find-in-page reach them — but a
   * canvas in a hidden container measures zero, so it would initialise with a
   * viewport it can never recover from, ten times over, on first paint.
   */
  const canvas = !active ? null : (
    <div
      ref={frame}
      className={clsx(
        'manual-flow manual-hide-print relative overflow-hidden rounded-card border border-gray-200 bg-gray-50 dark:border-gray-700 dark:bg-gray-900',
        full ? 'h-full' : height,
      )}
    >
      <ReactFlowProvider>
        <ReactFlow
          /*
           * Keyed on the chart, so opening a stage builds a new canvas rather
           * than swapping the boxes under the old one's viewport — which would
           * leave the new chart scrolled to wherever the last one was left.
           */
          key={definition.id ?? definition.title}
          nodes={nodes}
          edges={graph.edges}
          nodeTypes={NODE_TYPES}
          onNodeClick={(event, node) => node.data.drill && drill(node.data.drill)}
          /*
           * Opens at its first box, at a size somebody can read — never
           * fitted. Fitting is the obvious default and it is wrong for a tall
           * column: squeezed into a frame a third of its height, the words
           * become grey marks. A chart is read from the top anyway.
           */
          onInit={(instance) => {
            // After a frame, not during init: the canvas is measured here, and
            // on the first paint it has not been laid out yet — so reading it
            // immediately centres every chart against a width it never had.
            requestAnimationFrame(() => {
              const width = frame.current?.clientWidth ?? 900;
              const first = nodes[0];
              const zoom = 0.85;
              instance.setViewport({
                x: width / 2 - (first.position.x + first.width / 2) * zoom,
                // Below the zoom buttons, which sit in the top-left corner of
                // the same frame: on a phone the first box is wide enough to
                // run under them.
                y: 56 - first.position.y * zoom,
                zoom,
              });
            });
          }}
          minZoom={0.08}
          maxZoom={2}
          nodesDraggable={false}
          nodesConnectable={false}
          edgesFocusable={false}
          proOptions={{ hideAttribution: true }}
          /*
           * The page scrolls; the chart does not steal the wheel. Zoom is on
           * the buttons and on ctrl+wheel, which is what a reader scrolling
           * past a tall chart expects.
           */
          zoomOnScroll={false}
          panOnScroll={false}
          preventScrolling={false}
        >
          <Background variant={BackgroundVariant.Dots} gap={18} size={1} className="opacity-60" />
          <Panel position="top-left">
            <Zoom full={full} onToggleFull={() => setFull((v) => !v)} />
          </Panel>
        </ReactFlow>
      </ReactFlowProvider>
    </div>
  );

  /** Where you are, how to get back, and the way to the next stage. */
  const nav = !book ? null : (
    <div className="manual-hide-print mb-2 flex flex-wrap items-center gap-2">
      {openId ? (
        <>
          <button type="button" onClick={back} className={NAV_BUTTON}>
            <ArrowLeft className="size-3.5" aria-hidden="true" />
            All eight stages
          </button>
          <span className="text-xs text-gray-400 dark:text-gray-500" aria-hidden="true">
            ›
          </span>
          <span className="text-sm font-semibold text-gray-900 dark:text-gray-100">
            {definition.badge}: {definition.title}
          </span>

          <span className="ml-auto flex gap-2">
            <button
              type="button"
              onClick={() => step(-1)}
              disabled={at <= 0}
              className={clsx(NAV_BUTTON, 'disabled:opacity-40')}
            >
              <ArrowLeft className="size-3.5" aria-hidden="true" />
              Previous stage
            </button>
            <button
              type="button"
              onClick={() => step(1)}
              disabled={at < 0 || at >= book.order.length - 1}
              className={clsx(NAV_BUTTON, 'disabled:opacity-40')}
            >
              Next stage
              <ArrowRight className="size-3.5" aria-hidden="true" />
            </button>
          </span>
        </>
      ) : (
        <p className="text-sm text-gray-700 dark:text-gray-300">
          <span className="font-semibold">Eight stages, in this order.</span> Press one to see its
          steps, what is compulsory, and how to tell it is finished.
        </p>
      )}
    </div>
  );

  return (
    <figure className={clsx('not-prose', className)}>
      <figcaption className="manual-hide-print mb-2 flex flex-wrap items-center justify-between gap-2">
        <span className="text-xs text-gray-500 dark:text-gray-400">
          {!book && definition.title && (
            <span className="font-semibold uppercase tracking-wide">{definition.title}</span>
          )}
          <span className={clsx('normal-case', !book && 'ml-2')}>
            Drag to move around it. The buttons zoom, fit the whole chart, and open it full screen.
          </span>
        </span>
        {/* The overview has only boxes in a line; the key belongs where the
            shapes do. */}
        {(!book || openId) && <Legend />}
      </figcaption>

      {full ? (
        <div className="fixed inset-0 z-50 flex flex-col gap-2 overflow-auto bg-white p-3 dark:bg-gray-900">
          <div className="flex items-center justify-between gap-2">
            <span className="text-sm font-semibold text-gray-900 dark:text-gray-100">
              {definition.title}
            </span>
            {(!book || openId) && <Legend />}
          </div>
          {nav}
          {canvas}
        </div>
      ) : (
        <>
          {nav}
          {canvas}
        </>
      )}

      {/*
        The paper copy. Hidden on screen; this is what a printer gets, and it
        carries every chart — a printout that stopped at the overview would be
        a printout of eight headings.
      */}
      <div className="hidden print:block">
        {(book ? [book.root, ...book.order.map((id) => book.charts[id])] : [definition]).map(
          (chart) => (
            <FlowList key={chart.id ?? chart.title} flow={chart} className="mb-4" />
          ),
        )}
      </div>
    </figure>
  );
}

const NAV_BUTTON =
  'inline-flex items-center gap-1.5 rounded-sm border border-gray-300 bg-white px-2.5 py-1 text-xs font-semibold text-gray-700 hover:bg-gray-100 dark:border-gray-600 dark:bg-gray-800 dark:text-gray-200 dark:hover:bg-gray-700';

/** The key. The same words the boxes carry, so the two cannot disagree. */
function Legend() {
  return (
    <ul className="flex flex-wrap items-center gap-x-3 gap-y-1">
      {LEGEND.map((item) => (
        <li
          key={item.kind}
          className="flex items-center gap-1 text-[11px] text-gray-600 dark:text-gray-400"
        >
          <span
            className={clsx(
              'size-2.5 shrink-0',
              LEGEND_SWATCH[item.kind],
              item.kind === 'decision' ? 'rotate-45' : 'rounded-sm',
              item.kind === 'start' || item.kind === 'end' ? 'rounded-full' : '',
            )}
            aria-hidden="true"
          />
          {item.word}
        </li>
      ))}
    </ul>
  );
}

/** Zoom, fit, and full screen. Inside the canvas, so it has its viewport. */
function Zoom({ full, onToggleFull }) {
  const { zoomIn, zoomOut, fitView } = useReactFlow();

  const button =
    'grid size-7 place-items-center rounded-sm border border-gray-300 bg-white text-gray-600 hover:bg-gray-100 dark:border-gray-600 dark:bg-gray-800 dark:text-gray-300 dark:hover:bg-gray-700';

  return (
    <div className="flex gap-1">
      <button type="button" className={button} onClick={() => zoomIn()} aria-label="Zoom in">
        <Plus className="size-4" aria-hidden="true" />
      </button>
      <button type="button" className={button} onClick={() => zoomOut()} aria-label="Zoom out">
        <Minus className="size-4" aria-hidden="true" />
      </button>
      <button
        type="button"
        className={button}
        onClick={() => fitView({ duration: 200 })}
        aria-label="Fit the whole chart"
      >
        <Scan className="size-4" aria-hidden="true" />
      </button>
      <button
        type="button"
        className={button}
        onClick={onToggleFull}
        aria-label={full ? 'Leave full screen' : 'Open the chart full screen'}
      >
        {full ? (
          <Minimize2 className="size-4" aria-hidden="true" />
        ) : (
          <Maximize2 className="size-4" aria-hidden="true" />
        )}
      </button>
    </div>
  );
}

export default FlowChart;
