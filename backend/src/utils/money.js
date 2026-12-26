/**
 * Money.
 *
 * **Everything in this subsystem is integer paise.** Not rupees, not floats.
 * `0.1 + 0.2 !== 0.3` in JavaScript, and an invoice whose total disagrees
 * with the sum of its lines by one paisa is an invoice a school's accounts
 * department will refuse to pay — correctly, because it does not add up.
 *
 * Formatting happens at the edges: this module converts and renders, and
 * nothing else in the codebase does arithmetic on a rupee figure.
 */

/** Paise per rupee. Named because `100` in a formula is a question. */
const MINOR = 100;

/** `1500` → `150000`. Accepts a rupee figure from a form and rounds once. */
export const toPaise = (rupees) => Math.round(Number(rupees) * MINOR);

/** `150000` → `1500`. For display only; never feed this back into a sum. */
export const toRupees = (paise) => Number(paise) / MINOR;

/**
 * Apply a percentage discount.
 *
 * Rounded once, at the end, with `Math.round` — so a 7.5% discount on an odd
 * amount lands on a whole paisa rather than carrying a fraction into the
 * total. The discount is a percentage with up to two decimal places, which
 * is what a sales agreement actually says.
 */
export function applyDiscount(paise, percent) {
  if (!percent) return paise;
  return Math.round(paise * (1 - Number(percent) / 100));
}

/**
 * What a term costs.
 *
 * The per-year price multiplied by the years, then the term's discount — in
 * that order, because a discount applied per year and then multiplied gives a
 * different answer on odd amounts, and the agreement says "10% off a
 * three-year term", not "10% off each year".
 */
export function priceForTerm({ pricePerYearPaise, years, discountPercent = 0 }) {
  const gross = Math.round(Number(pricePerYearPaise) * Number(years));
  return { grossPaise: gross, netPaise: applyDiscount(gross, discountPercent) };
}

/**
 * Tax on a net amount.
 *
 * One rate per invoice rather than per line: this product sells one thing,
 * and per-line tax would be precision nobody has asked for and a second
 * rounding step to get wrong.
 */
export const taxOn = (netPaise, ratePercent = 0) =>
  Math.round(Number(netPaise) * (Number(ratePercent) / 100));

/**
 * `₹1,50,000.00` — the Indian grouping, which is not the Western one.
 *
 * `Intl` with `en-IN` gets the lakh/crore grouping right; writing it by hand
 * is the kind of thing that looks correct until the first seven-figure
 * invoice.
 */
export function formatPaise(paise, currency = 'INR') {
  return new Intl.NumberFormat('en-IN', {
    style: 'currency',
    currency,
    minimumFractionDigits: 2,
  }).format(toRupees(paise));
}

export default { toPaise, toRupees, applyDiscount, priceForTerm, taxOn, formatPaise };
