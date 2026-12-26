/**
 * What the organisation chart offers to do on each node.
 *
 * Worth testing because the table is the one place the chart decides what to
 * put in front of somebody, and the two ways it can be wrong are both quiet.
 * Offering an action a role cannot perform produces a dialog that fails on
 * save, with no clue why. Failing to offer one leaves a warning on the chart —
 * "No driver assigned" — that the product gives you no way to answer, which is
 * the state this screen was in before.
 *
 * It is not a security test: the server re-checks every one of these (ADR-009).
 * It is a test that the menu and the permission matrix agree.
 */
import { describe, it, expect } from 'vitest';

import {
  ACTION,
  ACTIONS,
  actionsFor,
  creatableBy,
} from '../src/modules/orgchart/nodeActions.js';
import { PERMISSIONS as P } from '../src/constants/permissions.js';

/** A `can()` that holds exactly the permissions it was given. */
const holding = (...permissions) => {
  const held = new Set(permissions);
  return (permission) => held.has(permission);
};

/** Roughly what each role carries, from backend/src/constants/roles.js. */
const SCHOOL_ADMIN = holding(
  P.CONTRACTOR_CREATE, P.CONTRACTOR_UPDATE,
  P.BUS_CREATE, P.BUS_UPDATE, P.DEVICE_VIEW,
  P.CLASS_CREATE, P.CLASS_UPDATE,
  P.STUDENT_CREATE, P.STUDENT_UPDATE,
  P.TEACHER_CREATE, P.TEACHER_UPDATE,
  P.DRIVER_CREATE, P.CARETAKER_CREATE,
  P.ROUTE_CREATE, P.ROUTE_UPDATE, P.STOP_CREATE,
  P.ASSIGNMENT_CREATE, P.ASSIGNMENT_VIEW,
  P.USER_CREATE,
);

const TRANSPORT_MANAGER = holding(
  P.BUS_UPDATE, P.DEVICE_VIEW,
  P.ROUTE_CREATE, P.ROUTE_UPDATE, P.STOP_CREATE,
  P.ASSIGNMENT_CREATE, P.ASSIGNMENT_VIEW,
);

const CONTRACTOR_ADMIN = holding(
  P.BUS_UPDATE, P.DEVICE_VIEW, P.DRIVER_CREATE, P.CARETAKER_CREATE,
);

const idsFor = (kind, can, key) => actionsFor({ kind, key }, can).map((a) => a.id);

describe('what a school administrator is offered', () => {
  it('can build a school from the root node', () => {
    expect(idsFor('SCHOOL', SCHOOL_ADMIN)).toEqual([
      ACTION.ADD_CONTRACTOR,
      ACTION.ADD_BUS,
      ACTION.ADD_CLASS,
      ACTION.ADD_ROUTE,
      ACTION.ADD_ADMIN,
    ]);
  });

  it('can put a child on a bus and attach a parent to them', () => {
    const ids = idsFor('STUDENT', SCHOOL_ADMIN);

    expect(ids).toContain(ACTION.ASSIGN_TRANSPORT);
    expect(ids).toContain(ACTION.LINK_PARENT);
  });

  it('can answer a bus that has no crew, from the node that says so', () => {
    /*
     * The warning and its remedy have to be on the same node. Before this,
     * `defaultDriverId` appeared nowhere in the frontend at all, so the chart
     * reported a gap the product could not fill.
     */
    expect(idsFor('DRIVER', SCHOOL_ADMIN)).toContain(ACTION.ASSIGN_CREW);
    expect(idsFor('CARETAKER', SCHOOL_ADMIN)).toContain(ACTION.ASSIGN_CREW);
    expect(idsFor('BUS', SCHOOL_ADMIN)).toContain(ACTION.ASSIGN_CREW);
  });
});

describe('a menu is narrowed to what the reader may actually do', () => {
  it('offers a transport manager the operations but not the roster', () => {
    // Holds bus.update but neither bus.create nor class.create.
    expect(idsFor('SCHOOL', TRANSPORT_MANAGER)).toEqual([ACTION.ADD_ROUTE]);
    expect(idsFor('BUS', TRANSPORT_MANAGER)).toContain(ACTION.ASSIGN_CREW);
    expect(idsFor('CLASS', TRANSPORT_MANAGER)).toEqual([]);
  });

  it('offers a contractor their own crew and nothing of the school’s', () => {
    expect(idsFor('CONTRACTOR', CONTRACTOR_ADMIN)).toEqual([
      ACTION.ADD_DRIVER,
      ACTION.ADD_CARETAKER,
    ]);
    expect(idsFor('SCHOOL', CONTRACTOR_ADMIN)).toEqual([]);
    expect(idsFor('STUDENT', CONTRACTOR_ADMIN)).toEqual([]);
    expect(idsFor('CLASS', CONTRACTOR_ADMIN)).toEqual([]);
  });

  it('offers somebody holding nothing an empty menu rather than a broken one', () => {
    const nobody = holding();
    for (const kind of Object.keys(ACTIONS)) {
      expect(actionsFor({ kind }, nobody)).toEqual([]);
    }
  });

  it('offers nothing on a kind that has no menu', () => {
    // A device is read from the chart; registering one is the bus's job.
    expect(idsFor('DEVICE', SCHOOL_ADMIN)).toEqual([]);
    expect(idsFor('ADMIN_USER', SCHOOL_ADMIN)).toEqual([]);
    expect(actionsFor(null, SCHOOL_ADMIN)).toEqual([]);
  });
});

describe('a section can be given what it is missing', () => {
  it('offers a class teacher and a student on the section itself', () => {
    const ids = idsFor('SECTION', SCHOOL_ADMIN, 'SECTION:CLS-1:abc');

    expect(ids).toContain(ACTION.ASSIGN_CLASS_TEACHER);
    expect(ids).toContain(ACTION.ADD_STUDENT);
  });

  it('offers to appoint one from the node that says there is none', () => {
    /*
     * The gap and its remedy on the same node. A chart that reports "No class
     * teacher" and offers nothing is the state every crewless bus was in.
     */
    const ids = idsFor('TEACHER', SCHOOL_ADMIN, 'SECTIONTEACHER:CLS-1:abc:none');
    expect(ids).toEqual([ACTION.ASSIGN_CLASS_TEACHER]);
  });

  it('offers a teacher in the directory their own classes instead', () => {
    // Same kind, worn by two different nodes: `when` tells them apart.
    const ids = idsFor('TEACHER', SCHOOL_ADMIN, 'TEACHER:TCH-9');

    expect(ids).toContain(ACTION.ASSIGN_CLASSES);
    expect(ids).not.toContain(ACTION.ASSIGN_CLASS_TEACHER);
  });

  it('offers a section nothing to somebody who may not change one', () => {
    expect(idsFor('SECTION', CONTRACTOR_ADMIN, 'SECTION:CLS-1:abc')).toEqual([]);
  });
});

describe('what can be added without starting from a node', () => {
  it('offers an administrator everything the school is built from', () => {
    const labels = creatableBy(SCHOOL_ADMIN).map((e) => e.label);

    /*
     * The hole this fills: a section cannot be given a class teacher by a
     * school with no teachers, and the node that would offer to create one is
     * the node that is missing.
     */
    expect(labels).toEqual(
      expect.arrayContaining(['Contractor', 'Bus', 'Route', 'Class', 'Student', 'Teacher']),
    );
  });

  it('offers a contractor only their own crew', () => {
    expect(creatableBy(CONTRACTOR_ADMIN).map((e) => e.label)).toEqual(['Driver', 'Caretaker']);
  });

  it('offers nothing to somebody who may create nothing', () => {
    expect(creatableBy(() => false)).toEqual([]);
  });
});

describe('the table itself is well formed', () => {
  it('names a real permission on every action', () => {
    const known = new Set(Object.values(P));

    for (const [kind, actions] of Object.entries(ACTIONS)) {
      for (const action of actions) {
        expect(known, `${kind}.${action.id}`).toContain(action.permission);
        expect(action.label, `${kind}.${action.id}`).toBeTruthy();
        expect(action.icon, `${kind}.${action.id}`).toBeTruthy();
      }
    }
  });

  it('does not offer the same action twice on one node', () => {
    for (const [kind, actions] of Object.entries(ACTIONS)) {
      const ids = actions.map((a) => a.id);
      expect(new Set(ids).size, kind).toBe(ids.length);
    }
  });
});
