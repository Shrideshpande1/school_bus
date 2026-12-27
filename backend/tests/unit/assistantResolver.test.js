/**
 * The resolver, with no network and no database.
 *
 * This is the suite that proves the product works at zero quota. If every
 * other test passed and this one failed, the assistant would be a feature
 * that stops working at eleven o'clock on the day somebody discovers it —
 * Google's free tier is counted in a couple of hundred calls a day for the
 * whole deployment, and the resolver is what keeps that from being the
 * product's ceiling.
 *
 * So the assertions are about coverage as much as correctness: the phrasings
 * below are the ones a transport office actually uses, and every one of them
 * must be answered without spending a call.
 */
import { describe, it, expect } from 'vitest';
import {
  resolve,
  normalise,
  extractBus,
  extractName,
  suggestionsFor,
  SHAPES,
} from '../../src/services/assistant/resolver.js';
import { TOOL_NAMES } from '../../src/services/assistant/tools.js';

/** Everything, so a shape is never missed because a tool was withheld. */
const ALL = TOOL_NAMES;

describe('normalise', () => {
  it('folds case, curly quotes and trailing punctuation', () => {
    expect(normalise('  Who is the DRIVER\u2019s mate?? ')).toBe("who is the driver's mate");
  });

  it('is empty for nothing', () => {
    expect(normalise(undefined)).toBe('');
    expect(normalise('   ')).toBe('');
  });
});

describe('extractBus', () => {
  it.each([
    ['who drives bus 7', '7'],
    ['driver of VAN-009', 'VAN-009'],
    ['where is KA01AB1234', 'KA01AB1234'],
    ['where is KA 01 AB 1234', 'KA01AB1234'],
    ['tell me about BUS-7F3K9Q', 'BUS-7F3K9Q'],
    ['bus no 12', '12'],
  ])('reads %s', (text, expected) => {
    expect(extractBus(text)).toBe(expected);
  });

  /**
   * The plural is the regression this file exists for.
   *
   * `bus` matched inside `buses`, so "where are the buses" captured the `es`
   * that followed and asked about a vehicle called ES — a question about the
   * whole fleet turned into a lookup that could only ever fail.
   */
  it.each([
    'where are the buses',
    'how many buses do we have',
    'list all buses',
    'where is the fleet',
    'the vehicles are fine',
  ])('does not invent a bus from %s', (text) => {
    expect(extractBus(text)).toBeNull();
  });
});

describe('extractName', () => {
  const after = /\b(?:of|for)\s+([A-Za-z][A-Za-z '.-]{1,60})/i;

  it('takes the name and stops at a word that cannot be part of one', () => {
    expect(extractName('phone number of Sunil Pawar please', after)).toBe('Sunil Pawar');
  });

  it('stops rather than swallowing the rest of the sentence', () => {
    expect(extractName('contact for Meera on the morning bus', after)).toBe('Meera');
  });

  it('is null when there is no name', () => {
    expect(extractName('phone number of the bus', after)).toBeNull();
  });
});

describe('resolve', () => {
  /**
   * The shapes an office actually asks, and what each must become.
   *
   * Written as the question a person types, not as the regex, so a change to
   * the matching that breaks a real phrasing fails here rather than passing
   * because the test was written from the implementation.
   */
  const CASES = [
    ['who drives bus 7', 'WHO_DRIVES', { bus: '7' }],
    ['Who is the driver of VAN-009?', 'WHO_DRIVES', { bus: 'VAN-009' }],
    ['who is the caretaker on bus 12', 'WHO_IS_CARETAKER', { bus: '12' }],
    ['what is the phone number of Sunil Pawar', 'CONTACT_OF', { person: 'Sunil Pawar' }],
    ['which bus is Aarav Deshpande on', 'BUS_OF_STUDENT', { student: 'Aarav Deshpande' }],
    ['who is on bus 7', 'STUDENTS_ON_BUS', { bus: '7' }],
    ['how many students are on VAN-009 in the morning', 'STUDENTS_ON_BUS', { bus: 'VAN-009', tripType: 'MORNING' }],
    ['where is bus 7', 'WHERE_IS_BUS', { bus: '7' }],
    ['where are the buses', 'WHERE_IS_BUS', {}],
    ['how full is bus 7', 'BUS_CAPACITY', { bus: '7' }],
    ['which route does bus 7 run', 'ROUTE_OF_BUS', { bus: '7' }],
    ['what stops are on route North Line', 'STOPS_OF_ROUTE', { route: 'North Line' }],
    ['what trips are running today', 'TRIPS_TODAY', { status: 'IN_PROGRESS' }],
    ['any open incidents', 'OPEN_SAFETY', {}],
    ['how is today going', 'OPERATIONS_TODAY', {}],
    ['how many buses are in maintenance', 'LIST_BUSES', { status: 'MAINTENANCE' }],
    ['list the classes', 'LIST_CLASSES', {}],
    ['who are the contractors', 'LIST_CONTRACTORS', {}],
    ['when does our subscription expire', 'BILLING', {}],
    ['who was absent today', 'ATTENDANCE', {}],
    ['how late were we this week', 'PUNCTUALITY', {}],
  ];

  it.each(CASES)('answers "%s" with no model call', (question, intent, args) => {
    const hit = resolve(question, ALL);
    expect(hit, `"${question}" was not recognised`).not.toBeNull();
    expect(hit.intent).toBe(intent);
    expect(hit.args).toEqual(args);
  });

  it('leaves a genuinely open question to the model', () => {
    expect(
      resolve('why did the bus not come this morning and what should I tell the parent', ALL),
    ).toBeNull();
  });

  it('is null for an empty question', () => {
    expect(resolve('', ALL)).toBeNull();
    expect(resolve('   ', ALL)).toBeNull();
  });

  /**
   * A shape the caller cannot run must read as "not understood", never as
   * "not allowed".
   *
   * The difference is a disclosure. "You may not ask that" confirms the
   * question is one the system recognises, which tells somebody narrowed out
   * of a collection that the collection is there.
   */
  it('does not match a shape whose tool the caller may not use', () => {
    expect(resolve('who drives bus 7', ['trips_today'])).toBeNull();
    expect(resolve('who was absent today', [])).toBeNull();
  });

  it('matches the same shape once the tool is allowed', () => {
    expect(resolve('who drives bus 7', ['get_bus'])?.intent).toBe('WHO_DRIVES');
  });
});

describe('the catalogue and the shapes agree', () => {
  it('every shape names a tool that exists', () => {
    for (const shape of SHAPES) {
      expect(TOOL_NAMES, `${shape.id} names a missing tool`).toContain(shape.tool);
    }
  });

  it('every shape id is unique', () => {
    const ids = SHAPES.map((s) => s.id);
    expect(new Set(ids).size).toBe(ids.length);
  });
});

describe('suggestionsFor', () => {
  it('offers nothing a caller cannot have answered', () => {
    expect(suggestionsFor([])).toEqual([]);
    expect(suggestionsFor(['trips_today'])).toEqual(['What is running right now?']);
  });
});
