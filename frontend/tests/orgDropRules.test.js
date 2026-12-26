/**
 * What dragging one node onto another is allowed to mean.
 *
 * Worth testing because the table is a closed list guarding writes to real
 * records, and both ways of getting it wrong are quiet. A pair that should not
 * match but does writes a field somebody did not ask to change. A pair that
 * should match but does not leaves a gesture that looks available and silently
 * does nothing — which is how the whole feature behaved while the drop target
 * was being worked out, and nothing in the UI said so.
 *
 * The `apply` functions are not exercised here: they are one API call each and
 * the browser drive (`npm run drive:org`) proves the round trip.
 */
import { describe, it, expect } from 'vitest';

import { ruleFor, DRAGGABLE } from '../src/modules/orgchart/dropRules.js';
import { ACTION } from '../src/modules/orgchart/nodeActions.js';
import { PERMISSIONS as P } from '../src/constants/permissions.js';

const node = (kind, key) => ({ kind, key: key ?? `${kind}:X-1`, label: kind });

const holding = (...permissions) => {
  const held = new Set(permissions);
  return (permission) => held.has(permission);
};

const ADMIN = holding(
  P.BUS_UPDATE,
  P.STUDENT_UPDATE,
  P.TEACHER_UPDATE,
  P.ASSIGNMENT_CREATE,
);

describe('what a drag may re-parent', () => {
  it('moves a bus between firms', () => {
    expect(ruleFor(node('BUS'), node('CONTRACTOR'), ADMIN)).toBeTruthy();
  });

  it('makes a bus school-owned', () => {
    expect(ruleFor(node('BUS'), node('OWN_FLEET', 'OWN_FLEET'), ADMIN)).toBeTruthy();
  });

  it('gives a bus a driver, a caretaker and a route', () => {
    for (const kind of ['DRIVER', 'CARETAKER', 'ROUTE']) {
      expect(ruleFor(node(kind), node('BUS'), ADMIN), kind).toBeTruthy();
    }
  });

  it('moves a child between sections and classes', () => {
    expect(ruleFor(node('STUDENT'), node('SECTION', 'SECTION:CLS-1:abc'), ADMIN)).toBeTruthy();
    expect(ruleFor(node('STUDENT'), node('CLASS', 'CLASSES:CLS-1'), ADMIN)).toBeTruthy();
  });

  it('makes a teacher from the directory the class teacher of a section', () => {
    const rule = ruleFor(node('TEACHER', 'TEACHER:TCH-1'), node('SECTION', 'SECTION:CLS-1:abc'), ADMIN);
    expect(rule).toBeTruthy();
  });

  it('does not let a section’s own class teacher be dropped on a section', () => {
    /*
     * That node *is* a section's class teacher, so dragging it somewhere means
     * nothing — the directory node is the one that can be given the post.
     */
    const held = node('TEACHER', 'SECTIONTEACHER:CLS-1:abc');
    expect(ruleFor(held, node('SECTION', 'SECTION:CLS-2:def'), ADMIN)).toBeNull();
  });
});

describe('what a drag may not do', () => {
  it('refuses a pair that means nothing', () => {
    expect(ruleFor(node('STOP'), node('TEACHER'), ADMIN)).toBeNull();
    expect(ruleFor(node('PARENT'), node('ROUTE'), ADMIN)).toBeNull();
    expect(ruleFor(node('DEVICE'), node('CLASS'), ADMIN)).toBeNull();
  });

  it('refuses a node dropped on itself', () => {
    const bus = node('BUS', 'BUS:B-1');
    expect(ruleFor(bus, bus, ADMIN)).toBeNull();
  });

  it('refuses when either node is missing', () => {
    expect(ruleFor(null, node('BUS'), ADMIN)).toBeNull();
    expect(ruleFor(node('BUS'), null, ADMIN)).toBeNull();
  });

  it('refuses a move the reader has no permission for', () => {
    // The server refuses it too; this only stops offering what cannot work.
    const noPermissions = holding();
    expect(ruleFor(node('BUS'), node('CONTRACTOR'), noPermissions)).toBeNull();
    expect(ruleFor(node('STUDENT'), node('CLASS'), holding(P.BUS_UPDATE))).toBeNull();
  });

  it('refuses a bus dropped on a class, and a child dropped on a firm', () => {
    expect(ruleFor(node('BUS'), node('CLASS'), ADMIN)).toBeNull();
    expect(ruleFor(node('STUDENT'), node('CONTRACTOR'), ADMIN)).toBeNull();
  });
});

describe('the pair that needs more than a field set', () => {
  it('opens the transport form rather than guessing', () => {
    /*
     * Putting a child on a bus looks like one field and is four: an assignment
     * needs a route and both stops as well, and the server refuses it without
     * them. So this pair opens the form that asks.
     */
    const rule = ruleFor(node('STUDENT'), node('BUS'), ADMIN);

    expect(rule.opens).toBe(ACTION.ASSIGN_TRANSPORT);
    expect(rule.apply).toBeUndefined();
  });
});

describe('the table itself is well formed', () => {
  it('only offers to pick up what can be put down somewhere', () => {
    expect(DRAGGABLE).toEqual(
      expect.arrayContaining(['BUS', 'DRIVER', 'CARETAKER', 'ROUTE', 'STUDENT', 'TEACHER']),
    );
    // A node that can be dragged and never dropped is a promise not kept.
    for (const kind of DRAGGABLE) {
      expect(['BUS', 'DRIVER', 'CARETAKER', 'ROUTE', 'STUDENT', 'TEACHER']).toContain(kind);
    }
  });

  it('describes every move it will make, so it can be confirmed', () => {
    const pairs = [
      ['BUS', 'CONTRACTOR'],
      ['BUS', 'OWN_FLEET'],
      ['DRIVER', 'BUS'],
      ['CARETAKER', 'BUS'],
      ['ROUTE', 'BUS'],
      ['STUDENT', 'SECTION'],
      ['STUDENT', 'CLASS'],
    ];

    for (const [from, to] of pairs) {
      const key = to === 'SECTION' ? 'SECTION:CLS-1:abc' : undefined;
      const rule = ruleFor(node(from), node(to, key), ADMIN);

      expect(rule, `${from} → ${to}`).toBeTruthy();
      expect(typeof rule.describe, `${from} → ${to}`).toBe('function');
      expect(rule.describe(node(from), node(to, key)), `${from} → ${to}`).toMatch(/\?$/);
      expect(rule.detail, `${from} → ${to}`).toBeTruthy();
    }
  });
});
