import { Handle, Position } from '@xyflow/react';
import { Link } from 'react-router-dom';
import clsx from 'clsx';
import { ArrowRight, ExternalLink } from 'lucide-react';

import { isDiamond } from './flowGraph.js';

/**
 * One box on a chart.
 *
 * Shape carries the meaning first — a pill starts and ends, a rectangle is
 * something you do, a diamond is a question that splits the path — and colour
 * only reinforces it. Every node also names its kind in words, so the chart
 * still reads when it is printed in grey or seen by somebody who cannot tell
 * amber from red.
 */

/** Shape, colour and the word that names each kind. */
const KINDS = {
  start: {
    word: 'Where you start',
    shape: 'rounded-full',
    box: 'bg-brand-600 border-brand-600 text-white dark:bg-brand-600 dark:border-brand-500',
    text: 'text-white',
    detail: 'text-white/80',
  },
  stage: {
    word: 'Stage',
    shape: 'rounded-card',
    box: 'bg-brand-50 border-brand-400 border-2 dark:bg-brand-900/40 dark:border-brand-600',
    text: 'text-brand-900 dark:text-brand-100',
    detail: 'text-brand-900/70 dark:text-brand-100/70',
  },
  step: {
    word: 'Something you do',
    shape: 'rounded-card',
    box: 'bg-white border-gray-300 dark:bg-gray-800 dark:border-gray-600',
    text: 'text-gray-900 dark:text-gray-100',
    detail: 'text-gray-600 dark:text-gray-400',
  },
  decision: {
    word: 'A question',
    shape: '',
    box: '',
    text: 'text-amber-900 dark:text-amber-100',
    detail: 'text-amber-900/75 dark:text-amber-100/75',
  },
  whatif: {
    word: 'What if',
    shape: '',
    box: '',
    text: 'text-amber-900 dark:text-amber-100',
    detail: 'text-amber-900/75 dark:text-amber-100/75',
  },
  must: {
    word: 'Compulsory',
    shape: 'rounded-card',
    box: 'bg-status-warn-bg border-amber-300 dark:bg-status-warn-bg-dk dark:border-amber-800',
    text: 'text-amber-900 dark:text-amber-100',
    detail: 'text-amber-900/80 dark:text-amber-100/80',
  },
  blocked: {
    word: 'This is what stops',
    shape: 'rounded-card',
    box: 'bg-status-danger-bg border-red-300 dark:bg-status-danger-bg-dk dark:border-red-800',
    text: 'text-red-900 dark:text-red-100',
    detail: 'text-red-900/80 dark:text-red-100/80',
  },
  done: {
    word: 'Finished when',
    shape: 'rounded-card',
    box: 'bg-status-ok-bg border-green-300 dark:bg-status-ok-bg-dk dark:border-green-800',
    text: 'text-green-900 dark:text-green-100',
    detail: 'text-green-900/80 dark:text-green-100/80',
  },
  note: {
    word: 'Meanwhile',
    shape: 'rounded-card',
    box: 'bg-gray-50 border-gray-300 border-dashed dark:bg-gray-800/70 dark:border-gray-600',
    text: 'text-gray-700 dark:text-gray-200',
    detail: 'text-gray-500 dark:text-gray-400',
  },
  end: {
    word: 'The end',
    shape: 'rounded-full',
    box: 'bg-teal-700 border-teal-700 text-white dark:bg-teal-700 dark:border-teal-600',
    text: 'text-white',
    detail: 'text-white/80',
  },
};

/** Who does it, when the chart says. */
const ACTORS = {
  office: 'Office',
  crew: 'Driver / caretaker',
  parent: 'Parent',
  system: 'Automatic',
};

const DIAMOND = { clipPath: 'polygon(50% 0%, 100% 50%, 50% 100%, 0% 50%)' };

export function ManualNode({ data }) {
  const kind = KINDS[data.kind] ?? KINDS.step;
  const diamond = isDiamond(data.kind);
  const badge = data.badge ?? (data.actor ? ACTORS[data.actor] : null);

  const body = (
    <>
      {badge && !diamond && (
        <p className="mb-0.5 text-[10px] font-bold uppercase tracking-wide opacity-70">{badge}</p>
      )}
      <p className={clsx('text-[13px] font-semibold leading-snug', kind.text)}>{data.label}</p>
      {data.detail && (
        <p className={clsx('mt-0.5 text-[11px] leading-snug', kind.detail)}>{data.detail}</p>
      )}
      {data.drillLabel && (
        <p className={clsx('mt-1 text-[11px] font-medium', kind.detail)}>{data.drillLabel}</p>
      )}
      {data.drill && (
        /*
         * A real button, not only a clickable box. The box is clickable too —
         * that is the obvious gesture — but a reader on a keyboard needs
         * something that takes focus and answers Enter, and anybody at all
         * needs to be told the box is a door before they press it.
         */
        <button
          type="button"
          className="nodrag nopan mt-1.5 inline-flex items-center gap-1 rounded-sm bg-brand-600 px-2 py-1 text-[11px] font-semibold text-white hover:bg-brand-700"
          onClick={(event) => {
            event.stopPropagation();
            data.onDrill?.(data.drill);
          }}
        >
          Open this stage
          <ArrowRight className="size-3" aria-hidden="true" />
        </button>
      )}
      {data.to && (
        <Link
          to={data.to}
          className={clsx(
            'nodrag nopan mt-1 inline-flex items-center gap-1 text-[11px] font-semibold underline',
            data.kind === 'start' || data.kind === 'end'
              ? 'text-white'
              : 'text-brand-700 dark:text-brand-300',
          )}
        >
          {data.toLabel ?? 'Open this screen'}
          <ExternalLink className="size-3" aria-hidden="true" />
        </Link>
      )}
    </>
  );

  return (
    <>
      {/*
        Four handles, two pairs. Down the page for the sequence; out to the
        right for an exception, which is drawn hanging off the side precisely
        so it cannot be mistaken for the next step.
      */}
      <Handle
        id="down"
        type="target"
        position={Position.Top}
        className="!opacity-0"
        isConnectable={false}
      />
      <Handle
        id="side"
        type="target"
        position={Position.Left}
        className="!opacity-0"
        isConnectable={false}
      />

      {diamond ? (
        /*
         * A real diamond, not a rectangle with a label. `clip-path` cannot
         * carry a border, so the outline is a second clipped layer underneath
         * — the cheapest way to get a two-tone shape that still prints.
         */
        <div className="relative size-full" title={kind.word}>
          <div
            className="absolute inset-0 bg-amber-400 dark:bg-amber-600"
            style={DIAMOND}
            aria-hidden="true"
          />
          <div
            className="absolute inset-[2px] bg-status-warn-bg dark:bg-status-warn-bg-dk"
            style={DIAMOND}
            aria-hidden="true"
          />
          <div className="absolute inset-x-[18%] inset-y-[22%] flex flex-col justify-center overflow-hidden text-center">
            {body}
          </div>
        </div>
      ) : (
        <div
          className={clsx(
            'size-full overflow-hidden border px-3 py-2',
            kind.shape,
            kind.box,
            data.kind === 'start' || data.kind === 'end'
              ? 'flex flex-col justify-center text-center'
              : '',
            data.drill && 'cursor-pointer hover:ring-2 hover:ring-brand-400',
          )}
          title={kind.word}
        >
          {body}
        </div>
      )}

      <Handle
        id="down"
        type="source"
        position={Position.Bottom}
        className="!opacity-0"
        isConnectable={false}
      />
      <Handle
        id="side"
        type="source"
        position={Position.Right}
        className="!opacity-0"
        isConnectable={false}
      />
    </>
  );
}

export default ManualNode;
