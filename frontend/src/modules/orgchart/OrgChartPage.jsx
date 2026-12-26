import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useDispatch, useSelector } from 'react-redux';
import {
  Background,
  BackgroundVariant,
  Controls,
  MiniMap,
  ReactFlow,
  ReactFlowProvider,
  useReactFlow,
} from '@xyflow/react';
import '@xyflow/react/dist/style.css';
import { FoldVertical, Maximize2, Plus, RefreshCw } from 'lucide-react';

import { orgChart } from '../../api/resources.js';
import { useRecord } from '../../hooks/useResource.js';
import { usePermission } from '../../hooks/useAuth.js';
import { selectActiveSchool, selectTenant } from '../../store/authSlice.js';
import { addToast } from '../../store/uiSlice.js';
import {
  Button,
  ConfirmDialog,
  ErrorState,
  IconButton,
  LoadingState,
} from '../../components/ui/index.js';
import { OrgFlowNode } from './OrgFlowNode.jsx';
import { OrgNodeDrawer } from './OrgNodeDrawer.jsx';
import { OrgChartDrawers } from './OrgChartDrawers.jsx';
import { OrgChartSearch } from './OrgChartSearch.jsx';
import {
  branchKeys,
  buildGraph,
  collapseFrom,
  findNode,
  initialExpanded,
  trailTo,
} from './flowGraph.js';
import { layoutGraph } from './flowLayout.js';
import { actionsFor, creatableBy } from './nodeActions.js';
import { PERMISSIONS as P } from '../../constants/permissions.js';
import { DRAGGABLE, ruleFor } from './dropRules.js';

/**
 * The organisation chart.
 *
 * One canvas, and it only ever grows. It opens at the school with its branches
 * beside it; opening a node adds that node's children next to it and brings the
 * new branch into view. Nothing is replaced, so the context you built up stays
 * on screen and there is nothing to come back from — the firm is still there
 * when you open one of its buses, and the bus is still there when you open its
 * riders.
 *
 * That is deliberately not a drill-down. A drill-down answers "what is inside
 * this?" by throwing away everything around it, which means seeing a vehicle in
 * the context of the firm that runs it takes two navigations and remembering
 * the first one.
 *
 * Reading and opening are separate gestures. Clicking a node opens the drawer
 * on the right — what it is, where it sits, and the actions that belong to it.
 * The chevron opens the branch. One click doing both would mean never being
 * able to read a node without also changing the picture you were reading.
 *
 * The deep branches still arrive on demand, and opening one is what asks for
 * it: opening a class fetches its roll in a single request, with each child's
 * parents and bus already attached.
 */
const NODE_TYPES = { org: OrgFlowNode };

/** Bring a set of nodes into view without zooming in past comfortable. */
const FRAME = { duration: 420, padding: 0.3, maxZoom: 1 };

export function OrgChartPage() {
  return (
    // The provider has to sit above anything calling `useReactFlow`, and the
    // canvas needs a parent with a real height or it collapses to nothing.
    <ReactFlowProvider>
      <OrgCanvas />
    </ReactFlowProvider>
  );
}

function OrgCanvas() {
  const dispatch = useDispatch();
  const tenant = useSelector(selectTenant);
  const { can } = usePermission();
  const { fitView } = useReactFlow();

  const fetchChart = useCallback(() => orgChart.get(), []);

  /*
   * Keyed on the tenant, not on a constant. The server roots the tree at
   * whatever school the request carries, so a system admin changing school has
   * asked for a different chart; without the key the screen keeps showing the
   * one it first loaded.
   */
  const { data, loading, error, reload } = useRecord(fetchChart, tenant?.schoolId ?? 'platform');

  /** Branches fetched since the tree loaded, by node key. */
  const [branches, setBranches] = useState({});
  /** Keys whose children are in flight, so a node can spin. */
  const [pending, setPending] = useState(() => new Set());
  /** Keys whose children are drawn. */
  const [expanded, setExpanded] = useState(() => new Set());
  /** The node whose drawer is open, by key. */
  const [openKey, setOpenKey] = useState(null);
  /** The form that is open: an action id and the node it was raised on. */
  const [action, setAction] = useState(null);
  /** The node a search landed on, ringed until something else is opened. */
  const [highlight, setHighlight] = useState(null);
  /** A drag waiting to be confirmed: the rule, and the two nodes it joins. */
  const [drop, setDrop] = useState(null);
  const [dropping, setDropping] = useState(false);

  /** What to bring into view once the next layout lands. */
  const frameNext = useRef(null);

  const grafted = useMemo(() => graft(data, branches), [data, branches]);

  /*
   * Open the root as soon as a tree arrives, and whenever a different one does.
   * Keyed on the root rather than run once: switching school replaces the tree,
   * and the keys from the old one mean nothing in the new.
   */
  useEffect(() => {
    if (grafted) setExpanded(initialExpanded(grafted));
  }, [grafted?.key]); // eslint-disable-line react-hooks/exhaustive-deps

  const openNode = useMemo(
    () => (openKey ? findNode(grafted, openKey) : null),
    [grafted, openKey],
  );

  const openTrail = useMemo(
    () => (openNode ? trailTo(grafted, openNode.key) : []),
    [grafted, openNode],
  );

  /**
   * Fetch one branch.
   *
   * Loaded once and kept, so closing a branch and opening it again does not ask
   * the server a second time. A save clears the lot, because the cheapest
   * correct answer to "what changed" is to find out.
   */
  const load = useCallback(
    async (node) => {
      if (!node?.ref || branches[node.key]) return null;

      setPending((keys) => new Set(keys).add(node.key));

      try {
        const { data: children } = await orgChart.children(node.ref, { limit: 50 });
        setBranches((held) => ({ ...held, [node.key]: children }));
        // The children themselves, so the caller can open them as well.
        return children;
      } catch (failure) {
        dispatch(
          addToast({
            message: failure?.message ?? 'That part of the chart could not be opened.',
            variant: 'error',
          }),
        );
        return null;
      } finally {
        setPending((keys) => {
          const next = new Set(keys);
          next.delete(node.key);
          return next;
        });
      }
    },
    [branches, dispatch],
  );

  /** Open a node's branch, or close it again. */
  const toggle = useCallback(
    async (node) => {
      if (expanded.has(node.key)) {
        setExpanded(collapseFrom(node, expanded));
        return;
      }

      if (node.ref && !branches[node.key]) {
        const arrived = await load(node);
        if (!arrived) return;
      }

      /*
       * Frame the new branch after it is laid out, not now: the children do not
       * exist on the canvas yet, and the keys are only useful once React Flow
       * has positions for them.
       */
      frameNext.current = node.key;

      /*
       * Only the node that was opened, never its children.
       *
       * A fetched group arrives two levels deep, and for a while this opened
       * the second level too, on the grounds that the data was already in the
       * browser and a click per child was a poor way to spend it. The result
       * was that opening a class of thirty put ninety boxes on the canvas:
       * every child, every parent, every bus. Depth nobody asked for is noise
       * however cheap it was to fetch — the children are there to be opened,
       * one at a time, by whoever wants one of them.
       */
      setExpanded((keys) => new Set(keys).add(node.key));
    },
    [expanded, branches, load],
  );

  const open = useCallback(
    async (node) => {
      if (!expanded.has(node.key)) await toggle(node);
      else frameOn(node.key);
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [expanded, toggle],
  );

  const frameOn = useCallback(
    (key) => {
      const node = findNode(grafted, key);
      if (!node) return;

      const keys = branchKeys(node).map((id) => ({ id }));
      fitView({ ...FRAME, nodes: keys });
    },
    [grafted, fitView],
  );

  const collapseAll = useCallback(() => {
    if (!grafted) return;
    setExpanded(initialExpanded(grafted));
    frameNext.current = grafted.key;
  }, [grafted]);

  /**
   * Open the way to a record somebody searched for, and ring it.
   *
   * The path comes from the server because the canvas cannot know it: a child
   * is behind a branch nobody has opened, so there is nothing on screen to walk.
   * Each step is opened in turn and the lazy ones are fetched on the way, which
   * is exactly what a person would do by hand.
   *
   * The record's own key is opened too, not just reached — somebody looking for
   * a child wants their parents and their bus, and somebody looking for a
   * teacher wants the classes they take. Landing on a closed node would be
   * finding them and then making them ask again.
   */
  const reveal = useCallback(
    async (match) => {
      const fetched = {};

      for (const stop of match.path) {
        if (stop.ref && !branches[stop.key]) {
          try {
            const { data: children } = await orgChart.children(stop.ref, { limit: 50 });
            fetched[stop.key] = children;
          } catch {
            dispatch(
              addToast({ message: `Could not open the way to ${match.label}.`, variant: 'error' }),
            );
            return;
          }
        }
      }

      /*
       * Merged in one go rather than per step. Each `setBranches` is a render,
       * and the loop reads `branches` from the closure it started with — so
       * setting them one at a time would refetch branches it had just loaded.
       */
      if (Object.keys(fetched).length) setBranches((held) => ({ ...held, ...fetched }));

      setExpanded((keys) => {
        const next = new Set(keys);

        /*
         * The way to the record, and not the record itself.
         *
         * Everything above it has to open or there is nothing to draw it under,
         * but opening the record too would put its parents and its bus on the
         * canvas as well — and somebody who searched for a child asked to see
         * the child, not three boxes. It is ringed and framed; opening it is
         * one more click, for whoever wants one.
         */
        for (const stop of match.path.slice(0, -1)) next.add(stop.key);

        return next;
      });

      setHighlight(match.key);

      // The chain, so the answer shows where the record sits and not only
      // that it exists.
      frameNext.current = match.path.map((stop) => stop.key);
    },
    [branches, dispatch],
  );

  const refresh = useCallback(() => {
    setBranches({});
    setHighlight(null);
    reload();
  }, [reload]);

  const { nodes, edges } = useMemo(() => {
    const graph = buildGraph(grafted, expanded, pending);
    return layoutGraph(graph.nodes, graph.edges);
  }, [grafted, expanded, pending]);

  /*
   * Bring whatever was just opened into view.
   *
   * Only what was opened — never the whole graph. Re-fitting everything on each
   * expansion would shrink the canvas a little further every time somebody
   * opened a branch, which is the thing an in-place canvas is supposed to avoid.
   */
  useEffect(() => {
    if (!nodes.length) return undefined;

    const target = frameNext.current;
    frameNext.current = null;

    // After paint: React Flow measures the nodes before it can frame them.
    const timer = setTimeout(() => {
      if (target) {
        /*
         * Either a branch that was opened, or a whole path that was revealed.
         *
         * A search is answered by showing the chain, not the record: landing
         * zoomed in on one box among its siblings tells you nothing about
         * where it sits, which is the question "find Ira Kulkarni" is really
         * asking. An opened branch is the opposite — the context is already on
         * screen, and what is new is the children.
         */
        const keys = Array.isArray(target)
          ? target
          : branchKeys(findNode(grafted, target));

        const framed = keys.map((id) => ({ id })).filter((n) => n.id);
        if (framed.length) fitView({ ...FRAME, nodes: framed });
        return;
      }

      // First paint, or a refresh: show what there is.
      fitView({ duration: 0, padding: 0.2, maxZoom: 1, minZoom: 0.5 });
    }, 80);

    return () => clearTimeout(timer);
  }, [nodes, grafted, fitView]);

  const raise = useCallback(
    (id, node) => {
      setOpenKey(null);
      setAction({ id, node, ancestors: [...trailTo(grafted, node.key)].reverse().slice(1) });
    },
    [grafted],
  );

  /*
   * The handlers live inside memoised nodes, so they travel with the data
   * rather than being closed over at render.
   *
   * `assign` is the gap-filling action for a node that is flagging one — "No
   * class teacher", "No driver assigned". It is the node's own first action,
   * so the chart never offers something the drawer would not.
   */
  const withHandlers = useMemo(
    () =>
      nodes.map((flow) => {
        const { node } = flow.data;
        const primary = node.status === 'WARNING' ? actionsFor(node, can)[0] : null;

        /*
         * Picked up only if dropping it somewhere would mean something. A bus
         * belongs to a firm and a child to a section, so those move; a stop
         * dropped on a teacher is not a thing, and offering the gesture anyway
         * would be offering something that can only ever fail.
         */
        const movable = DRAGGABLE.includes(node.kind) && can(P.ORG_CHART_VIEW);

        return {
          ...flow,
          data: {
            ...flow.data,
            onToggle: toggle,
            onAction: raise,
            assign: primary ?? null,
            highlighted: node.key === highlight,
            movable,
            // For the card that appears on hover: where this node sits.
            trail: trailTo(grafted, node.key).slice(0, -1),
          },
        };
      }),
    [nodes, toggle, raise, can, highlight, grafted],
  );

  /**
   * A line pulled from one node's handle onto another.
   *
   * This replaced dragging the whole box. Dragging a box is ambiguous — it
   * looks like arranging the picture, which this canvas does not let you do,
   * so the gesture that did nothing and the gesture that rewrote a record
   * looked identical. Pulling a line out of a handle can only mean one thing,
   * and it is visible while it happens.
   *
   * Nothing is written here. A connection is easy to draw by accident and
   * these change records other screens read, so the rule supplies a sentence
   * and the write waits for an answer to it.
   */
  const onConnect = useCallback(
    ({ source, target }) => {
      if (!source || !target || source === target) return;

      const from = findNode(grafted, source);
      const onto = findNode(grafted, target);
      const rule = ruleFor(from, onto, can);

      if (!rule) {
        dispatch(
          addToast({
            message: `${from?.label ?? 'That'} cannot be moved onto ${onto?.label ?? 'that'}.`,
            variant: 'info',
          }),
        );
        return;
      }

      // A pair that needs more than a field set opens the form instead.
      if (rule.opens) {
        raise(rule.opens, from);
        return;
      }

      setDrop({ rule, source: from, target: onto });
    },
    [grafted, can, dispatch, raise],
  );

  const applyDrop = useCallback(async () => {
    if (!drop) return;
    setDropping(true);

    try {
      await drop.rule.apply(drop.source, drop.target);
      dispatch(addToast({ message: `${drop.source.label} moved.`, variant: 'success' }));
      setDrop(null);
      refresh();
    } catch (failure) {
      dispatch(
        addToast({
          message: failure?.message ?? `${drop.source.label} could not be moved.`,
          variant: 'error',
        }),
      );
    } finally {
      setDropping(false);
    }
  }, [drop, dispatch, refresh]);

  if (loading) return <LoadingState label="Building the chart…" />;
  if (error) return <ErrorState error={error} onRetry={reload} />;
  if (!data) return null;

  /*
   * Opening a school from the platform tree. Acting inside a tenant is what the
   * school switcher does, so this does the same thing — and the next render
   * asks the server again, which answers with that school's tree.
   */
  const onNodeClick = (_event, flowNode) => {
    const { node } = flowNode.data;

    if (node.actOn?.schoolId) {
      dispatch(selectActiveSchool(node.actOn.schoolId));
      return;
    }

    setOpenKey(node.key);
  };

  const shown = nodes.length;
  const total = countNodes(grafted);

  return (
    <div className="flex h-[calc(100vh-7rem)] min-h-[32rem] flex-col gap-2">
      <div className="flex flex-wrap items-center gap-2 rounded-xl border border-gray-200 bg-white px-3 py-1.5 dark:border-gray-700 dark:bg-gray-800">
        <h1 className="hidden truncate text-sm font-semibold text-gray-900 lg:block dark:text-gray-100">
          {grafted?.label}
        </h1>

        <OrgChartSearch onPick={reveal} />

        <p className="hidden truncate text-xs text-gray-500 xl:block dark:text-gray-400">
          {shown} of {total} shown
        </p>

        <div className="ml-auto flex items-center gap-1">
          <CreateMenu can={can} onCreate={(id) => raise(id, grafted)} />
          <IconButton
            label="Close every branch"
            icon={FoldVertical}
            size="sm"
            onClick={collapseAll}
          />
          <IconButton
            label="Fit to the screen"
            icon={Maximize2}
            size="sm"
            onClick={() => fitView({ duration: 300, padding: 0.2, maxZoom: 1, minZoom: 0.3 })}
          />
          <IconButton label="Refresh" icon={RefreshCw} size="sm" onClick={refresh} />
        </div>
      </div>

      <div className="min-h-0 flex-1 overflow-hidden rounded-xl border border-gray-200 bg-gray-50 dark:border-gray-700 dark:bg-gray-900/40">
        <ReactFlow
          nodes={withHandlers}
          edges={edges}
          nodeTypes={NODE_TYPES}
          onNodeClick={onNodeClick}
          onConnect={onConnect}
          /*
           * The boxes are placed by dagre and never by hand, so nothing is
           * dragged. A line pulled from a handle is a different gesture with a
           * single meaning, and which nodes offer one is decided per node
           * below — a handle whose line is always refused is worse than none.
           */
          nodesDraggable={false}
          nodesConnectable
          connectionLineStyle={{ strokeWidth: 2, strokeDasharray: '5 4' }}
          /*
           * Wide enough to drop on a node rather than on its handle.
           *
           * A line only connects when it is released near a *target* handle,
           * which sits on a node's left edge — so aiming at the middle of a
           * box, which is what the box invites, landed on nothing and silently
           * did nothing. Half a node's width catches the obvious aim without
           * reaching the neighbour above or below, which is further away in
           * both directions.
           */
          connectionRadius={150}
          elementsSelectable
          proOptions={{ hideAttribution: true }}
          minZoom={0.2}
          maxZoom={1.6}
          fitView
        >
          <Background variant={BackgroundVariant.Dots} gap={18} size={1} className="!bg-transparent" />
          <Controls showInteractive={false} className="!shadow-sm" />
          <MiniMap
            pannable
            zoomable
            // Coloured by kind, so the minimap reads as the same picture.
            nodeColor={(n) => MINIMAP[n.data?.node?.kind] ?? '#94a3b8'}
            className="!bottom-2 !right-2 hidden !rounded-lg !border !border-gray-200 sm:block dark:!border-gray-700"
          />
        </ReactFlow>
      </div>

      {openNode && (
        <OrgNodeDrawer
          node={openNode}
          trail={openTrail}
          can={can}
          isOpen={expanded.has(openNode.key)}
          onClose={() => setOpenKey(null)}
          onOpenBranch={(node) => {
            setOpenKey(null);
            open(node);
          }}
          onAction={raise}
        />
      )}

      {drop && (
        <ConfirmDialog
          open
          onClose={() => setDrop(null)}
          onConfirm={applyDrop}
          loading={dropping}
          variant="primary"
          confirmLabel="Move"
          title={drop.rule.describe(drop.source, drop.target)}
          message={drop.rule.detail}
        />
      )}

      {action && (
        <OrgChartDrawers
          action={action.id}
          node={action.node}
          ancestors={action.ancestors}
          onClose={() => setAction(null)}
          onSaved={() => {
            setAction(null);
            refresh();
          }}
        />
      )}
    </div>
  );
}

/**
 * Add something the chart cannot reach.
 *
 * The canvas grows out of what exists, which leaves a hole: a section cannot be
 * given a class teacher by a school with no teachers, and the node that would
 * offer to create one is the node that is missing. So the same list of things
 * lives here, off the same permissions — make the record, then attach it from
 * its node.
 *
 * Everything it opens is raised against the school, which is the one node every
 * form can be created from without further context.
 */
function CreateMenu({ can, onCreate }) {
  const [open, setOpen] = useState(false);
  const wrap = useRef(null);

  const entries = useMemo(() => creatableBy(can), [can]);

  useEffect(() => {
    if (!open) return undefined;

    const away = (event) => {
      if (!wrap.current?.contains(event.target)) setOpen(false);
    };
    const key = (event) => {
      if (event.key === 'Escape') setOpen(false);
    };

    document.addEventListener('mousedown', away);
    document.addEventListener('keydown', key);
    return () => {
      document.removeEventListener('mousedown', away);
      document.removeEventListener('keydown', key);
    };
  }, [open]);

  if (!entries.length) return null;

  return (
    <div className="relative" ref={wrap}>
      <Button
        size="sm"
        icon={Plus}
        onClick={() => setOpen((o) => !o)}
        aria-haspopup="menu"
        aria-expanded={open}
      >
        Add
      </Button>

      {open && (
        <div
          role="menu"
          aria-label="Add to the school"
          className="absolute right-0 top-9 z-30 w-52 overflow-hidden rounded-lg border border-gray-200 bg-white py-1 shadow-lg dark:border-gray-700 dark:bg-gray-800"
        >
          {entries.map((entry) => {
            const Glyph = entry.icon;
            return (
              <button
                key={entry.id}
                type="button"
                role="menuitem"
                onClick={() => {
                  setOpen(false);
                  onCreate(entry.id);
                }}
                className="flex w-full items-center gap-2 px-3 py-1.5 text-left text-sm text-gray-700 transition hover:bg-gray-100 focus-visible:bg-gray-100 focus-visible:outline-none dark:text-gray-200 dark:hover:bg-gray-700"
              >
                <Glyph className="size-4 shrink-0 text-gray-400" aria-hidden="true" />
                {entry.label}
              </button>
            );
          })}
        </div>
      )}
    </div>
  );
}

/** Minimap swatches. Tailwind cannot see a computed class, so these are literal. */
const MINIMAP = {
  SCHOOL: '#0ea5e9',
  PLATFORM: '#4f46e5',
  ADMINISTRATORS: '#4f46e5',
  ADMIN_USER: '#4f46e5',
  CONTRACTOR: '#14b8a6',
  OWN_FLEET: '#f59e0b',
  BUS: '#3b82f6',
  DRIVER: '#f97316',
  CARETAKER: '#22c55e',
  STUDENT_GROUP: '#ec4899',
  STUDENT: '#ec4899',
  PARENT: '#22c55e',
  ASSIGNMENT: '#3b82f6',
  TEACHERS: '#a855f7',
  TEACHER: '#a855f7',
  CLASSES: '#f59e0b',
  CLASS: '#f59e0b',
  SECTION: '#a855f7',
  ROUTES: '#f97316',
  ROUTE: '#f97316',
  STOP: '#14b8a6',
  DEVICE_GROUP: '#0ea5e9',
  DEVICE: '#0ea5e9',
};

/** How much of the school there is, so the toolbar can say how much is shown. */
function countNodes(node) {
  if (!node) return 0;
  return 1 + (node.children ?? []).reduce((sum, child) => sum + countNodes(child), 0);
}

/**
 * Put the branches that have been fetched where they belong.
 *
 * Done at render rather than by mutating the tree, so the fetched branches and
 * the tree they hang from stay separate: a refresh throws away one and keeps
 * nothing stale from the other.
 */
function graft(node, branches) {
  if (!node) return null;

  const loaded = branches[node.key];
  const children = (loaded ?? node.children ?? []).map((child) => graft(child, branches));

  if (!loaded) return { ...node, children };

  // A branch that has arrived must stop advertising itself as one to fetch.
  return { ...node, children, loaded: true, hasChildren: children.length > 0 };
}

export default OrgChartPage;
