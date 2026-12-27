import { useMemo, useRef, useState } from 'react';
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
import { Maximize2, Minimize2, Minus, Plus, Scan } from 'lucide-react';

import { journeyToFlow, toGraph } from './flowGraph.js';
import { ManualNode } from './ManualNode.jsx';
import { LEGEND, LEGEND_SWATCH } from './legend.js';
import { FlowList } from './FlowList.jsx';

/**
 * The manual's flowcharts.
 *
 * A drawn graph, on a canvas you can zoom and open full screen — boxes,
 * diamonds and labelled arrows, placed by dagre. The content is still authored
 * as an ordered list of nodes in `manualContent.js`; nobody draws a diagram by
 * hand here, and the arrows are derived from the order, so the chart cannot
 * drift away from the words.
 *
 * Two things are deliberate:
 *
 *   **The canvas is not what prints.** React Flow renders into a transformed
 *   container with its own scroll surface; on paper it is a cropped rectangle.
 *   So the same flow is also rendered as a plain ordered list, hidden on
 *   screen and shown only when printing. One content file, two renderings,
 *   and the paper copy is complete.
 *
 *   **The first question is the same renderer.** Its journey — eight stages,
 *   their clicks, what is compulsory and the "what if" cases — is folded into
 *   a flow definition by `journeyToFlow`, rather than being a second UI with
 *   its own rules.
 */

const NODE_TYPES = { manual: ManualNode };

export function FlowChart({
  flow,
  journey,
  className,
  active = true,
  height = 'h-[30rem] sm:h-[38rem]',
}) {
  const definition = useMemo(() => (journey ? journeyToFlow(journey) : flow), [flow, journey]);
  const [full, setFull] = useState(false);
  /** The framed canvas, so the opening view can be measured against it. */
  const frame = useRef(null);

  const { nodes, edges } = useMemo(() => toGraph(definition), [definition]);
  if (!nodes.length) return null;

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
          nodes={nodes}
          edges={edges}
          nodeTypes={NODE_TYPES}
          /*
           * Opens at its first box, at a size somebody can read — never
           * fitted.
           *
           * Fitting is the obvious default and it is wrong for every chart
           * here: these are tall columns, so fitting one into a frame a third
           * of its height shrinks the words to grey marks. A chart is read
           * from the top anyway, so that is where it opens, and the fit button
           * is there for the overview.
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

  return (
    <figure className={clsx('not-prose', className)}>
      <figcaption className="manual-hide-print mb-2 flex flex-wrap items-center justify-between gap-2">
        <span className="text-xs text-gray-500 dark:text-gray-400">
          {definition.title && (
            <span className="font-semibold uppercase tracking-wide">{definition.title}</span>
          )}
          <span className="ml-2 normal-case">
            Drag to move around it. The buttons zoom, fit the whole chart, and open it full screen.
          </span>
        </span>
        <Legend />
      </figcaption>

      {full ? (
        <div className="fixed inset-0 z-50 flex flex-col gap-2 bg-white p-3 dark:bg-gray-900">
          <div className="flex items-center justify-between gap-2">
            <span className="text-sm font-semibold text-gray-900 dark:text-gray-100">
              {definition.title}
            </span>
            <Legend />
          </div>
          {canvas}
        </div>
      ) : (
        canvas
      )}

      {/* The paper copy. Hidden on screen; this is what a printer gets. */}
      <FlowList flow={definition} className="hidden print:block" />
    </figure>
  );
}

/** The key. The same words the boxes carry, so the two cannot disagree. */
function Legend() {
  return (
    <ul className="flex flex-wrap items-center gap-x-3 gap-y-1">
      {LEGEND.map((item) => (
        <li key={item.kind} className="flex items-center gap-1 text-[11px] text-gray-600 dark:text-gray-400">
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
