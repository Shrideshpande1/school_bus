/**
 * Period numbering.
 *
 * The one rule in the timetable drawer that is not form plumbing: the period
 * number is derived from where a row sits in its own day, never typed. The
 * server stores whatever it is sent, and a parent's screen renders it as "3rd
 * period", so a wrong number here is a wrong lesson there.
 */
import { describe, it, expect } from 'vitest';
import { numberPeriods } from '../src/modules/calendar/calendarLook.js';

describe('numbering a week', () => {
  it('numbers each day from one, independently', () => {
    const numbered = numberPeriods([
      { day: 'TUE', startTime: '08:00', endTime: '08:40', subject: 'Science' },
      { day: 'MON', startTime: '08:00', endTime: '08:40', subject: 'Mathematics' },
      { day: 'MON', startTime: '08:45', endTime: '09:25', subject: 'Marathi' },
    ]);

    expect(numbered.map((p) => [p.day, p.order, p.subject])).toEqual([
      ['MON', 1, 'Mathematics'],
      ['MON', 2, 'Marathi'],
      ['TUE', 1, 'Science'],
    ]);
  });

  it('puts the week in reading order whatever order it was typed in', () => {
    const numbered = numberPeriods([
      { day: 'FRI', startTime: '09:00', endTime: '09:40', subject: 'Art' },
      { day: 'MON', startTime: '09:00', endTime: '09:40', subject: 'History' },
      { day: 'WED', startTime: '09:00', endTime: '09:40', subject: 'Games' },
    ]);

    expect(numbered.map((p) => p.day)).toEqual(['MON', 'WED', 'FRI']);
  });

  it('orders a day by when the period starts, not when it was entered', () => {
    const numbered = numberPeriods([
      { day: 'MON', startTime: '11:00', endTime: '11:40', subject: 'Last' },
      { day: 'MON', startTime: '08:00', endTime: '08:40', subject: 'First' },
      { day: 'MON', startTime: '09:30', endTime: '10:10', subject: 'Middle' },
    ]);

    expect(numbered.map((p) => p.subject)).toEqual(['First', 'Middle', 'Last']);
    expect(numbered.map((p) => p.order)).toEqual([1, 2, 3]);
  });

  /*
   * The case the derivation exists for. Removing a row must close the gap:
   * a week numbered 1, 3, 4 would render on a parent's screen as a lesson
   * that is missing rather than one that was taken out.
   */
  it('closes the gap when a period is removed', () => {
    const week = [
      { day: 'MON', startTime: '08:00', endTime: '08:40', subject: 'Mathematics' },
      { day: 'MON', startTime: '08:45', endTime: '09:25', subject: 'Marathi' },
      { day: 'MON', startTime: '09:30', endTime: '10:10', subject: 'Science' },
    ];

    const withoutTheSecond = numberPeriods(week.filter((p) => p.subject !== 'Marathi'));

    expect(withoutTheSecond.map((p) => p.order)).toEqual([1, 2]);
  });

  it('leaves the rows it was given alone', () => {
    const week = [{ day: 'MON', startTime: '08:00', endTime: '08:40', subject: 'Mathematics' }];
    numberPeriods(week);

    expect(week[0].order).toBeUndefined();
  });

  it('survives an empty week rather than throwing on the way to the server', () => {
    expect(numberPeriods()).toEqual([]);
    expect(numberPeriods([])).toEqual([]);
  });
});
