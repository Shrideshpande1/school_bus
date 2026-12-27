import clsx from 'clsx';
import { Link } from 'react-router-dom';
import {
  ArrowRight,
  CircleCheckBig,
  Flag,
  GitBranch,
  Info,
  OctagonAlert,
} from 'lucide-react';

/**
 * The manual's flowcharts, as paper.
 *
 * The chart somebody sees on screen is a React Flow canvas (`FlowChart.jsx`).
 * A canvas prints as a cropped rectangle: it is a transformed, scrollable
 * surface, and a printer gets whatever happened to be inside the viewport. So
 * the same flow definition is rendered a second time here, as an ordered list
 * of cards joined by arrows — ordinary elements the browser knows how to
 * reflow and paginate — and that is the copy that prints. It is also the copy
 * a screen reader gets a sequence from.
 *
 * The shape every flow is written in:
 *
 *   { title, nodes: [ { id, kind, label, detail, actor, to, toLabel,
 *                       indent, branches } ] }
 *
 * `kind` decides the colour and the icon. `branches` belongs to a `decision`
 * and names, for each answer, the node that answer leads to — the node itself
 * still appears in `nodes` in its own place, so the reading order and the
 * chart are the same thing and cannot drift apart.
 *
 * Colour is never the only signal. Every node states its kind as a word, so
 * the chart survives being printed in grey and read by somebody who cannot
 * tell amber from red.
 */

/** Colour, icon and the word that names each kind. */
const KINDS = {
  start: {
    word: 'Start',
    icon: Flag,
    card: 'border-gray-300 bg-white dark:border-gray-600 dark:bg-gray-800',
    chip: 'bg-gray-100 text-gray-700 dark:bg-gray-700 dark:text-gray-200',
  },
  step: {
    word: 'Step',
    icon: null, // numbered instead
    card: 'border-brand-200 bg-brand-50 dark:border-brand-900 dark:bg-brand-900/25',
    chip: 'bg-brand-100 text-brand-800 dark:bg-brand-900/60 dark:text-brand-200',
  },
  stage: {
    word: 'Stage',
    icon: Flag,
    card: 'border-brand-300 bg-brand-50 dark:border-brand-700 dark:bg-brand-900/30',
    chip: 'bg-brand-100 text-brand-800 dark:bg-brand-900/60 dark:text-brand-200',
  },
  must: {
    word: 'Compulsory',
    icon: OctagonAlert,
    card: 'border-amber-200 bg-status-warn-bg dark:border-amber-900 dark:bg-status-warn-bg-dk',
    chip: 'bg-amber-100 text-amber-800 dark:bg-amber-900/60 dark:text-amber-200',
  },
  whatif: {
    word: 'What if',
    icon: GitBranch,
    card: 'border-amber-200 bg-status-warn-bg dark:border-amber-900 dark:bg-status-warn-bg-dk',
    chip: 'bg-amber-100 text-amber-800 dark:bg-amber-900/60 dark:text-amber-200',
  },
  done: {
    word: 'Finished when',
    icon: CircleCheckBig,
    card: 'border-green-200 bg-status-ok-bg dark:border-green-900 dark:bg-status-ok-bg-dk',
    chip: 'bg-green-100 text-green-800 dark:bg-green-900/60 dark:text-green-200',
  },
  decision: {
    word: 'Check',
    icon: GitBranch,
    card: 'border-amber-200 bg-status-warn-bg dark:border-amber-900 dark:bg-status-warn-bg-dk',
    chip: 'bg-amber-100 text-amber-800 dark:bg-amber-900/60 dark:text-amber-200',
  },
  blocked: {
    word: 'Blocked',
    icon: OctagonAlert,
    card: 'border-red-200 bg-status-danger-bg dark:border-red-900 dark:bg-status-danger-bg-dk',
    chip: 'bg-red-100 text-red-800 dark:bg-red-900/60 dark:text-red-200',
  },
  note: {
    word: 'Meanwhile',
    icon: Info,
    card: 'border-dashed border-gray-300 bg-gray-50 dark:border-gray-600 dark:bg-gray-800/60',
    chip: 'bg-gray-100 text-gray-600 dark:bg-gray-700 dark:text-gray-300',
  },
  end: {
    word: 'Done',
    icon: CircleCheckBig,
    card: 'border-green-200 bg-status-ok-bg dark:border-green-900 dark:bg-status-ok-bg-dk',
    chip: 'bg-green-100 text-green-800 dark:bg-green-900/60 dark:text-green-200',
  },
};

/**
 * Who does it.
 *
 * Named on the node rather than left to the prose, because the commonest
 * confusion in this product is which half of a flow happens in the office and
 * which happens on a phone on a bus.
 */
const ACTORS = {
  office: ['Office', 'bg-brand-100 text-brand-800 dark:bg-brand-900/60 dark:text-brand-200'],
  crew: ['Driver / caretaker', 'bg-violet-100 text-violet-800 dark:bg-violet-900/50 dark:text-violet-200'],
  parent: ['Parent', 'bg-teal-100 text-teal-800 dark:bg-teal-900/50 dark:text-teal-200'],
  system: ['Automatic', 'bg-gray-100 text-gray-700 dark:bg-gray-700 dark:text-gray-200'],
};

/** The arrow between two cards. Decoration: the list already carries order. */
function Connector() {
  return (
    <span className="flex h-5 justify-start pl-5" aria-hidden="true">
      <svg viewBox="0 0 8 20" className="h-5 w-2 text-gray-300 dark:text-gray-600" fill="none">
        <path d="M4 0 V13" stroke="currentColor" strokeWidth="2" />
        <path d="M0.5 12 L4 19 L7.5 12" stroke="currentColor" strokeWidth="2" fill="none" />
      </svg>
    </span>
  );
}

function Node({ node, index, nodes }) {
  const kind = KINDS[node.kind] ?? KINDS.step;
  const Icon = kind.icon;
  const actor = ACTORS[node.actor];

  return (
    <div
      className={clsx(
        'rounded-card border px-3 py-2',
        kind.card,
        // A side branch is drawn inset, so the spine stays readable as a spine.
        node.indent && 'ml-5 border-l-4',
      )}
    >
      <div className="flex flex-wrap items-center gap-1.5">
        <span
          className={clsx(
            'inline-flex items-center gap-1 rounded-sm px-1.5 py-0.5 text-[11px] font-semibold',
            kind.chip,
          )}
        >
          {Icon && <Icon className="size-3" aria-hidden="true" />}
          {/* A step is numbered; everything else is named only. */}
          {Icon ? kind.word : `${kind.word} ${index}`}
        </span>

        {actor && (
          <span className={clsx('rounded-sm px-1.5 py-0.5 text-[11px] font-medium', actor[1])}>
            {actor[0]}
          </span>
        )}
      </div>

      <p className="mt-1 text-sm font-medium text-gray-900 dark:text-gray-100">{node.label}</p>

      {node.detail && (
        <p className="mt-0.5 text-xs text-gray-600 dark:text-gray-400">{node.detail}</p>
      )}

      {node.to && (
        <Link
          to={node.to}
          className="mt-1.5 inline-flex items-center gap-1 text-xs font-medium text-brand-700 underline dark:text-brand-300"
        >
          {node.toLabel ?? 'Open this screen'}
          <ArrowRight className="size-3" aria-hidden="true" />
        </Link>
      )}

      {/*
        A check and its answers. Each answer names the card it leads to by that
        card's own words, so the reader never has to resolve an id — and
        because the target is a real node in the same list, an answer can never
        point at a step that does not exist.
      */}
      {node.branches?.length > 0 && (
        <ul className="mt-2 flex flex-wrap gap-1.5">
          {node.branches.map((branch) => {
            const target = nodes.find((n) => n.id === branch.goto);
            return (
              <li
                key={branch.label}
                className="inline-flex items-center gap-1 rounded-sm bg-white/70 px-1.5 py-0.5 text-[11px] text-gray-700 ring-1 ring-amber-200 dark:bg-gray-900/40 dark:text-gray-200 dark:ring-amber-900"
              >
                <span className="font-semibold">{branch.label}</span>
                <ArrowRight className="size-3 shrink-0" aria-hidden="true" />
                <span>{target?.label ?? branch.goto}</span>
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}

export function FlowList({ flow, className }) {
  if (!flow?.nodes?.length) return null;

  let stepNumber = 0;

  return (
    <figure className={clsx('not-prose', className)}>
      {flow.title && (
        <figcaption className="mb-2 text-xs font-semibold uppercase tracking-wide text-gray-500 dark:text-gray-400">
          {flow.title}
        </figcaption>
      )}

      <ol className="list-none">
        {flow.nodes.map((node, i) => {
          if (node.kind === 'step') stepNumber += 1;
          return (
            <li key={node.id}>
              {i > 0 && <Connector />}
              <Node node={node} index={stepNumber} nodes={flow.nodes} />
            </li>
          );
        })}
      </ol>
    </figure>
  );
}

export default FlowList;
