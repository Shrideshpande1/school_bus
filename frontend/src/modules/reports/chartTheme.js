/**
 * Chart tokens.
 *
 * Every colour a chart draws with is here, in one place, for the reason the
 * rest of the design system exists in `styles/index.css`: a palette scattered
 * across four chart components drifts into four palettes. These are JavaScript
 * values rather than CSS custom properties because `recharts` paints `fill` and
 * `stroke` attributes from props — a Tailwind class cannot reach inside an SVG
 * it does not render.
 *
 * ## Why these three hues and not the product's status colours
 *
 * The obvious choice for "travelled / absent / unmarked" is green, grey and
 * amber, and it is wrong. Run them through a colour-vision check and the
 * amber↔red and amber↔green pairs land below the threshold at which a reader
 * with deuteranopia — roughly one man in twelve — can separate two adjacent
 * segments of the same stacked bar. The grey fails differently: it has almost
 * no chroma, so it reads as "no data" rather than as a category.
 *
 * The three below are a validated set: every adjacent pair separates for normal
 * vision and under simulated protanopia, deuteranopia and tritanopia, in both
 * light and dark, against the surfaces this product's cards actually use. The
 * dark column is the same three hues re-stepped for a dark card, not the light
 * values dimmed — a mid-green on near-black loses exactly the contrast that
 * made it readable.
 *
 * One residual: aqua sits a little under 3:1 against a white card. That is
 * allowed only with relief, which is why every chart on this screen carries a
 * legend *and* a figures table rather than relying on the fill alone.
 *
 * ## Why colour never carries meaning by itself here
 *
 * `CLAUDE.md` requires this product to stay accessible, and the reason is more
 * specific than the rule: these screens tell a school whether children were
 * accounted for. Every series is named in a legend, every number is reachable
 * in the table view behind each chart's own toggle, and the orange slot is
 * always the thing worth looking at — an unknown outcome, or a late bus — so
 * the chart has a consistent grammar even for a reader who sees no hue at all.
 */

/** Light-mode marks, on the white card surface. */
const LIGHT = {
  good: '#1baf7a',
  neutral: '#2a78d6',
  attention: '#eb6834',
  axis: '#9ca3af',
  grid: '#e5e7eb',
  surface: '#ffffff',
  text: '#374151',
};

/** Dark-mode marks, on `dark:bg-gray-800`. Re-stepped, not dimmed. */
const DARK = {
  good: '#199e70',
  neutral: '#3987e5',
  attention: '#d95926',
  axis: '#6b7280',
  grid: '#374151',
  surface: '#1f2937',
  text: '#d1d5db',
};

export const chartTokens = (isDark) => (isDark ? DARK : LIGHT);

/**
 * The series of each stacked chart, bottom to top.
 *
 * Order is part of the accessibility argument, not a layout preference: the
 * validated separation is between *adjacent* pairs, so re-ordering these
 * silently weakens the check they passed. The `tone` maps each series onto the
 * product's own status vocabulary for the figures table, which is text and can
 * use it freely.
 */
export const ATTENDANCE_SERIES = [
  { key: 'travelled', label: 'Travelled', slot: 'good', tone: 'ok' },
  { key: 'absent', label: 'Marked absent', slot: 'neutral', tone: 'idle' },
  { key: 'unmarked', label: 'Never marked', slot: 'attention', tone: 'warn' },
];

export const PUNCTUALITY_SERIES = [
  { key: 'onTime', label: 'On time', slot: 'good', tone: 'ok' },
  { key: 'early', label: 'Left early', slot: 'neutral', tone: 'idle' },
  { key: 'late', label: 'Late', slot: 'attention', tone: 'warn' },
];

/** "2026-10-02" -> "2 Oct". The axis has no room for the year it shares with every other tick. */
export const shortDay = (iso) => {
  const date = new Date(`${iso}T00:00:00Z`);
  return date.toLocaleDateString(undefined, { day: 'numeric', month: 'short', timeZone: 'UTC' });
};

/** A percentage, or an em dash when there was nothing to compute one from. */
export const pct = (value) => (value === null || value === undefined ? '—' : `${value}%`);

/** Signed minutes, so "4 min late" and "4 min early" never read the same. */
export const minutes = (value) => {
  if (value === null || value === undefined) return '—';
  if (value === 0) return 'on the minute';
  return value > 0 ? `${value} min late` : `${Math.abs(value)} min early`;
};

export default { chartTokens, ATTENDANCE_SERIES, PUNCTUALITY_SERIES, shortDay, pct, minutes };
