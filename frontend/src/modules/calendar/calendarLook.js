/**
 * How calendar entries look, in one place.
 *
 * The office screen and the family screen render the same events and the same
 * holidays. A second copy of these tables is a promise that one of them will
 * eventually call a sports day something different.
 */
import {
  BookOpenCheck,
  CalendarDays,
  Dumbbell,
  PartyPopper,
  Plane,
  Sun,
  Umbrella,
  Users,
} from 'lucide-react';

export const WEEKDAYS = [
  { value: 'MON', label: 'Monday', short: 'Mon' },
  { value: 'TUE', label: 'Tuesday', short: 'Tue' },
  { value: 'WED', label: 'Wednesday', short: 'Wed' },
  { value: 'THU', label: 'Thursday', short: 'Thu' },
  { value: 'FRI', label: 'Friday', short: 'Fri' },
  { value: 'SAT', label: 'Saturday', short: 'Sat' },
  { value: 'SUN', label: 'Sunday', short: 'Sun' },
];

const EVENT_ICONS = {
  FUNCTION: PartyPopper,
  SPORTS: Dumbbell,
  PARENT_MEETING: Users,
  EXAM: BookOpenCheck,
  TRIP: Plane,
  OTHER: CalendarDays,
};

export const eventIcon = (kind) => EVENT_ICONS[kind] ?? CalendarDays;

export const EVENT_KIND_LABEL = {
  FUNCTION: 'Function',
  SPORTS: 'Sports',
  PARENT_MEETING: 'Parents meeting',
  EXAM: 'Exam',
  TRIP: 'Trip',
  OTHER: 'Event',
};

export const EVENT_KIND_TONE = {
  FUNCTION: 'info',
  SPORTS: 'ok',
  PARENT_MEETING: 'info',
  EXAM: 'warn',
  TRIP: 'info',
  OTHER: 'idle',
};

export const EVENT_KINDS = Object.entries(EVENT_KIND_LABEL).map(([value, label]) => ({
  value,
  label,
}));

const HOLIDAY_ICONS = {
  PUBLIC: Sun,
  SCHOOL: CalendarDays,
  VACATION: Umbrella,
  EXAM: BookOpenCheck,
  WEATHER: Umbrella,
  OTHER: CalendarDays,
};

export const holidayIcon = (kind) => HOLIDAY_ICONS[kind] ?? CalendarDays;

export const HOLIDAY_KIND_LABEL = {
  PUBLIC: 'Public holiday',
  SCHOOL: 'School holiday',
  VACATION: 'Vacation',
  EXAM: 'Exam break',
  WEATHER: 'Weather',
  OTHER: 'Other',
};

export const HOLIDAY_KINDS = Object.entries(HOLIDAY_KIND_LABEL).map(([value, label]) => ({
  value,
  label,
}));

/**
 * Number a week's periods, 1-based within each day.
 *
 * Period numbers are derived rather than typed. "Third period" means the
 * third one that day, so a number somebody has to keep in step with a list
 * they are adding to and removing from is a number that will eventually
 * disagree with it — and the disagreement would reach a parent's screen as a
 * missing or duplicated lesson.
 *
 * Sorting first means the rows go up in the order a week is read, whatever
 * order they were typed in.
 */
export function numberPeriods(periods = []) {
  const order = WEEKDAYS.map((d) => d.value);
  const counters = new Map();

  return [...periods]
    .sort(
      (a, b) =>
        order.indexOf(a.day) - order.indexOf(b.day) ||
        String(a.startTime).localeCompare(String(b.startTime)),
    )
    .map((period) => {
      const next = (counters.get(period.day) ?? 0) + 1;
      counters.set(period.day, next);
      return { ...period, order: next };
    });
}
