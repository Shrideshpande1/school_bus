/**
 * The templated answers.
 *
 * Every case here is a sentence the first version of the composer got wrong
 * against real seeded data, which is why they are worth pinning. A template
 * cannot hallucinate, but it can very easily read badly — and an answer that
 * reads badly about which children are on which bus is not a cosmetic fault.
 */
import { describe, it, expect } from 'vitest';
import { renderTemplate } from '../../src/services/assistant/composer.js';

describe('where_is_bus', () => {
  /**
   * "0 buses are reporting and 9 buses have no live fix (six names)".
   *
   * Two faults in one sentence: a zero spelled out as though it were news,
   * and a list silently six long under a total of nine.
   */
  it('does not announce a count of zero, and admits what it truncated', () => {
    const buses = Array.from({ length: 9 }, (_, i) => ({
      fleetNumber: `BUS-00${i + 1}`,
      position: null,
      health: 'OFFLINE',
      lastFixSecondsAgo: null,
    }));

    const text = renderTemplate('where_is_bus', { count: 9, buses });

    expect(text).toContain('None of the 9 buses');
    expect(text).not.toMatch(/\b0 buses\b/);
    expect(text).toContain('and 1 more');
  });

  it('reports a single bus with the age of its fix, not a timestamp', () => {
    const text = renderTemplate('where_is_bus', {
      count: 1,
      buses: [
        {
          fleetNumber: 'BUS-001',
          position: { lat: 18.4012345, lng: 76.5612345 },
          health: 'LIVE',
          lastFixSecondsAgo: 240,
        },
      ],
    });

    expect(text).toContain('BUS-001');
    expect(text).toContain('4 min ago');
  });

  it('says plainly when a named bus has no fix at all', () => {
    const text = renderTemplate('where_is_bus', {
      count: 1,
      buses: [{ fleetNumber: 'BUS-009', position: null, health: 'OFFLINE', lastFixSecondsAgo: null }],
    });

    expect(text).toContain('no live position');
    expect(text).toContain('never');
  });
});

describe('open_safety', () => {
  /**
   * One open deviation read as "0 open incidents, 0 open emergencies and 1
   * unresolved deviation" — three facts to work through for one piece of
   * news, when zero is the normal state for all three.
   */
  it('reports only what is actually open', () => {
    const text = renderTemplate('open_safety', {
      incidents: { count: 0, items: [] },
      emergencies: { count: 0, items: [] },
      deviations: { count: 1, items: [] },
      unavailable: [],
    });

    expect(text).toBe('1 unresolved deviation.');
  });

  it('says so when nothing is open', () => {
    const text = renderTemplate('open_safety', {
      incidents: { count: 0, items: [] },
      emergencies: { count: 0, items: [] },
      deviations: { count: 0, items: [] },
      unavailable: [],
    });

    expect(text).toContain('Nothing open on the safety side');
  });

  it('names the part the caller could not see rather than hiding the gap', () => {
    const text = renderTemplate('open_safety', {
      incidents: { count: 2, items: [] },
      emergencies: null,
      deviations: { count: 0, items: [] },
      unavailable: ['emergencies'],
    });

    expect(text).toContain('2 open incidents');
    expect(text).toContain('You cannot see emergencies');
  });
});

describe('billing', () => {
  /**
   * `String(new Date()).slice(0, 10)` is `"Tue Nov 06"` — a date with no
   * year, in the one sentence whose whole subject is when something ends.
   */
  it('renders a Date as an ISO day, not as the head of a Date string', () => {
    const text = renderTemplate('billing', {
      subscription: {
        package: 'Standard',
        status: 'ACTIVE',
        isTrial: false,
        endsOn: new Date('2029-11-05T00:00:00.000Z'),
      },
    });

    expect(text).toBe('On the Standard package, active, until 2029-11-05.');
  });

  it('marks a trial as one', () => {
    const text = renderTemplate('billing', {
      subscription: { package: 'Trial', status: 'TRIAL', isTrial: true, endsOn: null },
    });

    expect(text).toContain('(a trial)');
  });

  it('carries the service’s own note when there is no subscription', () => {
    expect(
      renderTemplate('billing', { subscription: null, note: 'This school is not on a package.' }),
    ).toBe('This school is not on a package.');
  });
});

describe('bus_crew', () => {
  it('reads as one sentence, not as two joined by "and with"', () => {
    const text = renderTemplate('bus_crew', {
      bus: { fleetNumber: 'BUS-001' },
      driver: { name: 'Rahul Patil', phone: '+91 90000 10001' },
      caretaker: { name: 'Sneha Jadhav', phone: '+91 90000 20001' },
    });

    expect(text).toBe(
      'BUS-001 is driven by Rahul Patil (+91 90000 10001) and looked after by Sneha Jadhav (+91 90000 20001).',
    );
  });

  /**
   * A driver-only van has no caretaker by design, and saying "no caretaker
   * assigned" about one reads as a gap the school should close. It is not a
   * gap; it is the vehicle.
   */
  it('explains a driver-only vehicle rather than reporting a missing caretaker', () => {
    const text = renderTemplate('bus_crew', {
      bus: { fleetNumber: 'VAN-009' },
      driver: { name: 'Vikram Salunkhe', phone: null },
      caretaker: null,
      crewMode: 'DRIVER_ONLY',
    });

    expect(text).toContain('driver-only vehicle');
    expect(text).not.toContain('no caretaker assigned');
  });
});

describe('students_on_bus', () => {
  it('counts the whole list even when it only names part of it', () => {
    const students = Array.from({ length: 20 }, (_, i) => ({ name: `Child ${i + 1}` }));
    const text = renderTemplate('students_on_bus', {
      bus: { fleetNumber: 'BUS-001' },
      count: 20,
      students,
    });

    expect(text).toContain('20 students are on BUS-001');
    expect(text).toContain('and 8 more');
  });

  it('is plain about an empty bus', () => {
    expect(
      renderTemplate('students_on_bus', { bus: { fleetNumber: 'BUS-009' }, count: 0, students: [] }),
    ).toBe('No students are assigned to BUS-009.');
  });
});

describe('route_stops', () => {
  it('keeps the stops in order, which a comma list would lose', () => {
    const text = renderTemplate('route_stops', {
      route: { name: 'Route West' },
      stopCount: 3,
      stops: [{ name: 'Ganj Golai' }, { name: 'Market' }, { name: 'School' }],
    });

    expect(text).toContain('Ganj Golai → Market → School');
  });
});

describe('a template that does not fit its result', () => {
  /**
   * Returning null rather than throwing is what lets the orchestrator fall
   * through to narration. A template whose assumption about the shape was
   * wrong is a bug to fix, not a reason to fail the user's question.
   */
  it('declines instead of throwing', () => {
    expect(renderTemplate('bus_crew', {})).toBeNull();
    expect(renderTemplate('no_such_template', { a: 1 })).toBeNull();
  });
});
