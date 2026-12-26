/**
 * Money.
 *
 * Every figure in the billing subsystem is integer paise. These tests exist
 * because the failure mode is not a crash — it is an invoice that is one
 * paisa out, which a school's accounts department will refuse to pay and
 * nobody will be able to explain.
 */
import { describe, it, expect } from 'vitest';
import {
  applyDiscount,
  formatPaise,
  priceForTerm,
  taxOn,
  toPaise,
  toRupees,
} from '../../src/utils/money.js';

describe('converting', () => {
  it('turns rupees into paise', () => {
    expect(toPaise(1500)).toBe(150_000);
    expect(toPaise(0)).toBe(0);
  });

  /*
   * The reason this module exists. `19.99 * 100` is `1998.9999999999998` in
   * IEEE 754, and `Math.floor` of that is a rupee short.
   */
  it('rounds the float that a rupee figure arrives as', () => {
    expect(toPaise(19.99)).toBe(1999);
    expect(toPaise(0.1 + 0.2)).toBe(30);
  });

  it('comes back again', () => {
    expect(toRupees(150_000)).toBe(1500);
    expect(toRupees(1999)).toBe(19.99);
  });
});

describe('discounts', () => {
  it('takes a percentage off', () => {
    expect(applyDiscount(100_000, 10)).toBe(90_000);
  });

  it('is a no-op at zero', () => {
    expect(applyDiscount(100_000, 0)).toBe(100_000);
    expect(applyDiscount(100_000, undefined)).toBe(100_000);
  });

  /* A fractional percentage must still land on a whole paisa. */
  it('rounds to a whole paisa', () => {
    const discounted = applyDiscount(33_333, 7.5);
    expect(Number.isInteger(discounted)).toBe(true);
    expect(discounted).toBe(30_833);
  });
});

describe('pricing a term', () => {
  it('multiplies first, then discounts', () => {
    const { grossPaise, netPaise } = priceForTerm({
      pricePerYearPaise: 120_000,
      years: 3,
      discountPercent: 10,
    });

    expect(grossPaise).toBe(360_000);
    expect(netPaise).toBe(324_000);
  });

  /*
   * The order matters, and not only in theory: at ₹166.66 a year on a
   * three-year term at 12.5%, discounting the whole and discounting each
   * year give 43,748 and 43,749 paise. The agreement says "12.5% off a
   * three-year term", so the whole is what is discounted.
   */
  it('differs from discounting each year separately, and takes the agreement’s reading', () => {
    const perYear = 16_666;
    const percent = 12.5;

    const together = priceForTerm({
      pricePerYearPaise: perYear,
      years: 3,
      discountPercent: percent,
    });
    const separately = Math.round(perYear * (1 - percent / 100)) * 3;

    expect(together.netPaise).toBe(43_748);
    expect(separately).toBe(43_749);
    expect(together.netPaise).not.toBe(separately);
  });

  it('leaves a one-year term at the list price', () => {
    const { grossPaise, netPaise } = priceForTerm({ pricePerYearPaise: 120_000, years: 1 });
    expect(grossPaise).toBe(120_000);
    expect(netPaise).toBe(120_000);
  });
});

describe('tax', () => {
  it('is a whole number of paise', () => {
    expect(taxOn(100_000, 18)).toBe(18_000);
    expect(Number.isInteger(taxOn(33_333, 18))).toBe(true);
  });

  it('is nothing at zero', () => {
    expect(taxOn(100_000)).toBe(0);
  });
});

describe('formatting', () => {
  /*
   * Indian grouping is lakh/crore, not thousands all the way up. Writing it
   * by hand looks correct until the first seven-figure invoice.
   */
  it('groups the Indian way', () => {
    const formatted = formatPaise(15_000_000);

    expect(formatted).toContain('1,50,000');
    expect(formatted).not.toContain('150,000');
  });

  it('always shows the paise', () => {
    expect(formatPaise(150_000)).toMatch(/1,500\.00$/);
  });
});
