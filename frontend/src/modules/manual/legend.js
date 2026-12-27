/**
 * The key under a chart.
 *
 * Its own file, and not part of the node component, so the words on a box and
 * the words in the key are one list that cannot drift — and so the component
 * file exports a component and nothing else.
 */

export const LEGEND = [
  { kind: 'start', word: 'Where you start' },
  { kind: 'step', word: 'Something you do' },
  { kind: 'decision', word: 'A question — the path splits' },
  { kind: 'must', word: 'Compulsory' },
  { kind: 'blocked', word: 'What stops you' },
  { kind: 'end', word: 'The end' },
];

export const LEGEND_SWATCH = {
  start: 'bg-brand-600',
  step: 'bg-white border border-gray-400 dark:bg-gray-700',
  decision: 'bg-amber-400',
  must: 'bg-status-warn-bg border border-amber-400 dark:bg-amber-900',
  blocked: 'bg-status-danger-bg border border-red-400 dark:bg-red-900',
  end: 'bg-teal-700',
};
