import { memo, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Handle, Position } from '@xyflow/react';
import clsx from 'clsx';
import { ChevronRight, Link2, Loader2 } from 'lucide-react';

import { styleFor } from './nodeStyles.js';
import { NodeHoverCard } from './NodeHoverCard.jsx';

/**
 * One box on the canvas.
 *
 * Three gestures, deliberately distinct, because they do three different
 * things. The body opens the drawer — reading a node is the commonest thing by
 * far and should be the easiest. The chevron opens the branch, adding that
 * node's children beside it. The **dot on the right edge** is dragged onto
 * another node to say "this belongs over there".
 *
 * That dot replaced dragging the whole box. Dragging a box is ambiguous — it
 * looks like arranging the picture, which this canvas does not let you do, so
 * the gesture that did nothing and the gesture that rewrote a record looked
 * exactly alike. A handle is a thing you pull a line out of, which is the only
 * thing it can mean, and the line is visible while you do it.
 *
 * Resting on a box shows the rest of what is known about it, which saves
 * opening the drawer to read one phone number.
 */

/** Statuses the chart draws attention to, rather than merely reports. */
const ALERT = {
  WARNING: 'text-status-warn',
  OVER_CAPACITY: 'text-status-danger',
  INACTIVE: 'text-status-idle',
  SUSPENDED: 'text-status-danger',
  TRUNCATED: 'text-status-warn',
};

/** Long enough not to fire while the pointer crosses a node on its way past. */
const HOVER_DELAY = 420;

/** Long enough to walk the pointer from the node down into the card. */
const CLOSE_GRACE = 220;

/** The gap kept between the card and the edge of the window. */
const EDGE = 12;

function OrgFlowNodeImpl({ data, selected }) {
  const { node, depth, canOpen, open, loading, assign, highlighted, movable, trail } = data;
  const style = styleFor(node.kind);
  const Icon = style.icon;

  const alert = ALERT[node.status];
  const hasCount = node.count !== null && node.count !== undefined;
  const root = depth === 0;

  /*
   * Where the card should appear, in screen coordinates — not whether it is
   * open. The card is rendered through a portal, so it needs a position rather
   * than a parent to be positioned against.
   */
  const [card, setCard] = useState(null);
  const wrapper = useRef(null);
  const timer = useRef(null);
  const cardEl = useRef(null);

  useEffect(() => () => clearTimeout(timer.current), []);

  const enter = () => {
    clearTimeout(timer.current);
    timer.current = setTimeout(() => {
      const rect = wrapper.current?.getBoundingClientRect();
      if (!rect) return;

      /*
       * Beside the node, not below it.
       *
       * The card takes pointer events — it has to, or a phone number cannot be
       * copied out of it — so wherever it sits, it sits *over* something. Below
       * is the worst place: that is where the next sibling is, and the next
       * sibling is what somebody is most likely to click next. To the right is
       * the gutter between a node and its children, which is empty unless the
       * branch is open.
       *
       * Flipped to the left near the right edge of the window, where there is
       * no gutter to use.
       */
      const WIDTH = 320;
      const room = window.innerWidth - rect.right > WIDTH + 24;

      setCard({
        x: room ? rect.right + 12 : rect.left - 12,
        y: rect.top,
        flip: !room,
        /*
         * Never taller than the window, whatever is inside it. The card's own
         * sections scroll, so a bus with forty children on it loses nothing by
         * this — it just stops being a card that begins above the top of the
         * screen and ends below the bottom of it.
         */
        maxHeight: window.innerHeight - EDGE * 2,
        // Measured below, once there is something to measure.
        placed: false,
      });
    }, HOVER_DELAY);
  };

  /**
   * Keep the card on the screen.
   *
   * The node is the anchor, so the card opens at the node's own top — which is
   * the right place for every node but the ones near the bottom, where a card
   * several hundred pixels tall runs off the end of the window and the half
   * that matters is the half you cannot see. There is no honest way to know how
   * tall it will be before it exists (it depends on how many fields the node
   * carries and how many children are underneath it), so it is measured after
   * the first paint and pulled back up by however much it overhangs.
   *
   * `useLayoutEffect`, not `useEffect`: this runs before the browser paints, so
   * the correction is not a visible jump.
   */
  useLayoutEffect(() => {
    if (!card || card.placed) return;

    const height = cardEl.current?.offsetHeight ?? 0;
    const lowest = window.innerHeight - EDGE - height;

    setCard((prev) =>
      prev ? { ...prev, y: Math.max(EDGE, Math.min(prev.y, lowest)), placed: true } : prev,
    );
  }, [card]);

  /**
   * Closing, but not immediately.
   *
   * The card is a thing to use — values are copied out of it and a long list
   * inside it is scrolled and filtered — so the pointer has to be able to
   * travel from the node into the card. That journey crosses the gap between
   * them, which is a `mouseleave` on the node, so closing at once would make
   * the card impossible to reach. The grace period is cancelled by the card's
   * own `mouseenter`.
   */
  const leave = () => {
    clearTimeout(timer.current);
    timer.current = setTimeout(() => setCard(null), CLOSE_GRACE);
  };

  /** The pointer made it into the card: it stays until it leaves the card. */
  const holdOpen = () => clearTimeout(timer.current);

  const hovered = Boolean(card);

  return (
    // The positioning context for the handles and the card, and deliberately
    // not the thing with `overflow-hidden` on it — that would clip both.
    <div ref={wrapper} className="relative h-full w-full" onMouseEnter={enter} onMouseLeave={leave}>
      <div
        className={clsx(
          'group relative flex h-full w-full items-center gap-2 overflow-hidden rounded-xl pr-1.5',
          'border bg-white shadow-sm transition dark:bg-gray-800',
          /*
           * Three states, and they mean different things. `highlighted` is the
           * record a search landed on and has to be findable in a graph that
           * may have grown by thirty nodes to reach it, so it is the loudest.
           */
          highlighted
            ? 'border-amber-400 ring-2 ring-amber-400/50 shadow-md'
            : selected
              ? 'border-brand-500 ring-2 ring-brand-500/30'
              : 'border-gray-200 hover:border-brand-400 dark:border-gray-700',
          // An open node is the shoulder its branch hangs off.
          open && !selected && !highlighted && 'border-gray-300 dark:border-gray-600',
        )}
      >
        <span className={clsx('h-full w-1.5 shrink-0', style.accent)} aria-hidden="true" />

        <span
          className={clsx(
            'grid shrink-0 place-items-center rounded-lg shadow-sm',
            root ? 'size-9' : 'size-8',
            style.solid,
          )}
        >
          <Icon className={root ? 'size-5' : 'size-4'} aria-hidden="true" />
        </span>

        <span className="min-w-0 flex-1 py-1 text-left">
          <span className="block truncate text-sm font-semibold text-gray-900 dark:text-gray-100">
            {node.label}
          </span>

          {/* The kind in words. Colour is never the only cue. */}
          <span className="block truncate text-[10px] font-semibold uppercase tracking-wide text-gray-400">
            {style.label}
          </span>

          {node.caption && (
            <span className={clsx('block truncate text-xs', alert ?? 'text-gray-500 dark:text-gray-400')}>
              {node.caption}
            </span>
          )}
        </span>

        {/*
          * An empty post, with the way to fill it. A node that says "No class
          * teacher" and offers nothing is a chart reporting a problem the
          * product cannot fix — which is what every crewless bus was before.
          */}
        {assign && (
          <button
            type="button"
            onClick={(event) => {
              event.stopPropagation();
              data.onAction?.(assign.id, node);
            }}
            onMouseDown={(event) => event.stopPropagation()}
            title={assign.label}
            className="nodrag shrink-0 rounded-md bg-status-warn/10 px-1.5 py-0.5 text-[11px] font-semibold text-status-warn transition hover:bg-status-warn/20 focus-visible:outline-2 focus-visible:outline-brand-600"
          >
            Assign
          </button>
        )}

        {hasCount && (
          <span
            className={clsx(
              'shrink-0 rounded-md px-1.5 py-0.5 text-xs font-bold tabular-nums',
              alert ? 'bg-status-danger/10 text-status-danger' : style.pill,
            )}
          >
            {node.count}
          </span>
        )}

        {canOpen && (
          <button
            type="button"
            // The canvas owns click and drag; without this React Flow swallows it.
            onClick={(event) => {
              event.stopPropagation();
              data.onToggle?.(node);
            }}
            onMouseDown={(event) => event.stopPropagation()}
            aria-expanded={open}
            aria-label={`${open ? 'Close' : 'Open'} ${node.label}`}
            title={`${open ? 'Close' : 'Open'} ${node.label}`}
            className={clsx(
              'nodrag grid size-6 shrink-0 place-items-center rounded-md transition',
              'focus-visible:outline-2 focus-visible:outline-brand-600',
              open
                ? 'bg-brand-50 text-brand-700 dark:bg-gray-700 dark:text-brand-300'
                : 'text-gray-400 hover:bg-brand-50 hover:text-brand-700 dark:hover:bg-gray-700 dark:hover:text-brand-300',
            )}
          >
            {loading ? (
              <Loader2 className="size-4 animate-spin" aria-hidden="true" />
            ) : (
              <ChevronRight
                className={clsx('size-4 transition-transform', open && 'rotate-90')}
                aria-hidden="true"
              />
            )}
          </button>
        )}
      </div>

      {/*
        * Where a line lands. Every node can be connected *to*, because what may
        * be dropped on what is decided by the pair, and refusing the line
        * before it is drawn would mean saying so for every node on screen.
        */}
      <Handle
        type="target"
        position={Position.Left}
        isConnectable
        className={clsx(
          '!h-2.5 !w-2.5 !border-2 !border-white !bg-gray-300 dark:!border-gray-800',
          'transition-colors',
        )}
      />

      {/*
        * Where a line is pulled from. Only on nodes that can actually be moved
        * somewhere: a handle offering a gesture that is always refused is worse
        * than no handle.
        */}
      {movable ? (
        <Handle
          type="source"
          position={Position.Right}
          isConnectable
          title={`Drag from here to move ${node.label}`}
          className={clsx(
            '!h-3.5 !w-3.5 !border-2 !border-white !bg-brand-500 dark:!border-gray-800',
            '!cursor-crosshair transition hover:!bg-brand-600 hover:!scale-125',
          )}
        />
      ) : (
        <Handle type="source" position={Position.Right} isConnectable={false} className="!opacity-0" />
      )}

      {/* Says what the dot is for, the first time somebody goes near it. */}
      {movable && hovered && (
        <span className="pointer-events-none absolute -right-1 top-1/2 z-20 flex -translate-y-1/2 translate-x-full items-center gap-1 whitespace-nowrap rounded bg-gray-900/90 px-1.5 py-0.5 text-[10px] font-medium text-white">
          <Link2 className="size-3" aria-hidden="true" />
          drag to move
        </span>
      )}

      {hovered && (
        /*
         * Through a portal, and not inside the node.
         *
         * Rendered in place, the card's text becomes part of the node's own DOM
         * — so a contractor whose card lists "BUS-001" underneath it starts
         * matching a search for the bus of that name, and anything selecting a
         * node by its text picks the wrong one. It was also clipped by the
         * canvas and hung over whatever was beneath it, swallowing clicks.
         *
         * Out here it is positioned against the viewport instead, which is why
         * the hover handler measures rather than just setting a flag. It takes
         * pointer events, so the card can be reached, scrolled and copied from.
         */
        createPortal(
          <div
            ref={cardEl}
            className={clsx(
              'fixed z-[60]',
              card.flip && '-translate-x-full',
              // Until it has been measured it is positioned on a guess, so it
              // is laid out but not yet shown. One frame, never seen.
              !card.placed && 'invisible',
            )}
            style={{ left: card.x, top: card.y }}
          >
            <NodeHoverCard
              node={node}
              trail={trail}
              maxHeight={card.maxHeight}
              onEnter={holdOpen}
              onLeave={leave}
            />
          </div>,
          document.body,
        )
      )}
    </div>
  );
}

export const OrgFlowNode = memo(OrgFlowNodeImpl);

export default OrgFlowNode;
