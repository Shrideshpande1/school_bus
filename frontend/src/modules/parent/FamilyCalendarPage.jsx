import { useCallback, useMemo, useState } from 'react';
import { format, isSameDay } from 'date-fns';
import clsx from 'clsx';
import { Bus as BusIcon, CalendarDays, History } from 'lucide-react';

import { calendar as calendarApi } from '../../api/resources.js';
import { useRecord } from '../../hooks/useResource.js';
import {
  Badge,
  Card,
  CardBody,
  EmptyState,
  ErrorState,
  LoadingState,
  Select,
  Tabs,
} from '../../components/ui/index.js';
import { TimetableGrid } from '../calendar/TimetableGrid.jsx';
import { DateBlock } from '../calendar/DateBlock.jsx';
import {
  eventIcon,
  holidayIcon,
  EVENT_KIND_LABEL,
  EVENT_KIND_TONE,
  HOLIDAY_KIND_LABEL,
  WEEKDAYS,
} from '../calendar/calendarLook.js';

/**
 * A family's calendar.
 *
 * One request, not three. `/me/calendar` answers with this family's children,
 * their classes' current timetables, the declared holidays and the events that
 * concern them — so the screen never has to work out which class 10 exam
 * applies to a nursery child, and a parent never has to read an announcement
 * to find out that term dates moved (`PA-11`).
 *
 * Three tabs rather than one long scroll, because the three are asked about
 * at different times: the timetable on a school night, the events across a
 * term, the holidays when planning around them. Timetable opens on today.
 */
const PANEL_ID = 'family-calendar-panel';

const TABS = [
  { value: 'timetable', label: 'Timetable' },
  { value: 'events', label: 'Events' },
  { value: 'holidays', label: 'Holidays' },
];

export function FamilyCalendarPage() {
  const [tab, setTab] = useState('timetable');

  const fetcher = useCallback(() => calendarApi.myCalendar(), []);
  const { data, loading, error, reload } = useRecord(fetcher, 'me-calendar');

  if (loading) return <LoadingState label="Loading your calendar…" />;
  if (error) return <ErrorState error={error} onRetry={reload} />;

  return (
    <div className="space-y-4">
      <Tabs tabs={TABS} value={tab} onChange={setTab} label="Calendar sections" panelId={PANEL_ID} />

      <div id={PANEL_ID} role="tabpanel" aria-labelledby={`tab-${tab}`} tabIndex={-1}>
        {tab === 'timetable' && <TimetableView data={data} />}
        {tab === 'events' && <EventsView events={data?.events ?? []} />}
        {tab === 'holidays' && <HolidaysView holidays={data?.holidays ?? []} />}
      </div>
    </div>
  );
}

/* -------------------------------------------------------------------------- */

/** `date-fns` gives 0 for Sunday; the timetable's week starts on Monday. */
const TODAY = ['SUN', 'MON', 'TUE', 'WED', 'THU', 'FRI', 'SAT'][new Date().getDay()];

function TimetableView({ data }) {
  const timetables = useMemo(() => data?.timetables ?? [], [data]);
  const children = useMemo(() => data?.children ?? [], [data]);

  const [classId, setClassId] = useState(() => String(timetables[0]?.classId?._id ?? ''));
  const [chosenDay, setChosenDay] = useState(TODAY);

  const current =
    timetables.find((t) => String(t.classId?._id) === classId) ?? timetables[0] ?? null;

  const daysWithPeriods = useMemo(
    () => new Set((current?.periods ?? []).map((p) => p.day)),
    [current],
  );

  /*
   * Opening on today is right on a school night and wrong on a Sunday, or at
   * a school that does not teach on Saturdays — and the day picker only
   * offers the days that have periods, so a parent landing on an untaught day
   * was shown "nothing timetabled" with no obvious way back to a day that
   * has something on it. Fall through to the first taught day instead.
   */
  const day = daysWithPeriods.has(chosenDay)
    ? chosenDay
    : (WEEKDAYS.find((d) => daysWithPeriods.has(d.value))?.value ?? chosenDay);

  /*
   * Who this timetable belongs to, said the way a parent would say it. With
   * one child the class name alone is noise; with three it is the only thing
   * that tells the tabs apart.
   */
  const childOptions = useMemo(
    () =>
      timetables.map((t) => {
        const id = String(t.classId?._id);
        const names = children
          .filter((c) => c.classId === id)
          .map((c) => c.name.split(' ')[0])
          .join(', ');
        return { value: id, label: names ? `${names} · Class ${t.classId?.name}` : `Class ${t.classId?.name}` };
      }),
    [timetables, children],
  );

  if (!current) {
    return (
      <Card>
        <EmptyState
          icon={CalendarDays}
          title="No timetable published yet"
          description="Your child's class teacher has not published a timetable. It will appear here as soon as they do."
        />
      </Card>
    );
  }

  const forDay = (current.periods ?? []).filter((p) => p.day === day);

  return (
    <div className="space-y-3">
      {childOptions.length > 1 && (
        <Select
          label="Whose timetable"
          options={childOptions}
          value={classId || childOptions[0].value}
          onChange={(e) => setClassId(e.target.value)}
        />
      )}

      {/*
        A revision is the one thing on this screen a parent might otherwise
        miss, so it is called out rather than left as a version number.
      */}
      {current.version > 1 && (
        <Card>
          <CardBody className="flex items-start gap-2.5 py-2.5">
            <History className="mt-0.5 size-4 shrink-0 text-status-warn" aria-hidden="true" />
            <p className="text-sm text-gray-700 dark:text-gray-200">
              This timetable changed
              {current.publishedAt
                ? ` on ${format(new Date(current.publishedAt), 'd MMMM')}`
                : ''}
              .{current.changeNote ? ` ${current.changeNote}` : ''}
            </p>
          </CardBody>
        </Card>
      )}

      {/* Day picker, because a parent is reading one day, not a grid. */}
      <div className="flex flex-wrap gap-1.5" role="group" aria-label="Day">
        {WEEKDAYS.filter((d) => daysWithPeriods.has(d.value)).map((d) => (
          <button
            key={d.value}
            type="button"
            onClick={() => setChosenDay(d.value)}
            aria-pressed={day === d.value}
            className={clsx(
              'rounded px-3 py-1.5 text-sm font-medium transition-colors',
              day === d.value
                ? 'bg-brand-500 text-white'
                : 'bg-white text-gray-600 hover:bg-gray-100 dark:bg-gray-800 dark:text-gray-300 dark:hover:bg-gray-700',
            )}
          >
            {d.short}
          </button>
        ))}
      </div>

      <Card>
        <CardBody>
          {forDay.length === 0 ? (
            <p className="text-sm text-gray-500 dark:text-gray-400">
              Nothing timetabled for {WEEKDAYS.find((d) => d.value === day)?.label ?? 'that day'}.
            </p>
          ) : (
            <TimetableGrid periods={forDay} />
          )}
        </CardBody>
      </Card>
    </div>
  );
}

/* -------------------------------------------------------------------------- */

function EventsView({ events }) {
  if (events.length === 0) {
    return (
      <Card>
        <EmptyState
          icon={CalendarDays}
          title="Nothing coming up"
          description="School events and programmes will appear here."
        />
      </Card>
    );
  }

  return (
    <ul className="space-y-2">
      {events.map((event) => {
        const Icon = eventIcon(event.kind);

        return (
          <li key={event.publicId}>
            <Card>
              <div className="flex items-start gap-3 p-3">
                <DateBlock date={event.startsOn} />

                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <Icon className="size-4 shrink-0 text-brand-600 dark:text-brand-300" aria-hidden="true" />
                    <h3 className="text-sm font-semibold text-gray-900 dark:text-gray-100">
                      {event.title}
                    </h3>
                    <Badge tone={EVENT_KIND_TONE[event.kind] ?? 'idle'}>
                      {EVENT_KIND_LABEL[event.kind] ?? 'Event'}
                    </Badge>
                  </div>

                  <p className="mt-0.5 text-xs text-gray-500 dark:text-gray-400">
                    {whenLabel(event)}
                    {event.venue ? ` · ${event.venue}` : ''}
                  </p>

                  {event.description && (
                    <p className="mt-1 whitespace-pre-line text-sm text-gray-700 dark:text-gray-200">
                      {event.description}
                    </p>
                  )}

                  {/*
                    The transport line is the reason most parents open this
                    screen at all, so it is styled to be found, not read past.
                  */}
                  {event.affectsTransport && (
                    <p className="mt-1.5 flex items-start gap-1.5 rounded-sm bg-status-warn-bg px-2 py-1.5 text-sm text-status-warn dark:bg-status-warn-bg-dk dark:text-status-warn-dk">
                      <BusIcon className="mt-0.5 size-3.5 shrink-0" aria-hidden="true" />
                      <span>{event.transportNote || 'Transport changes that day.'}</span>
                    </p>
                  )}
                </div>
              </div>
            </Card>
          </li>
        );
      })}
    </ul>
  );
}

/* -------------------------------------------------------------------------- */

function HolidaysView({ holidays }) {
  if (holidays.length === 0) {
    return (
      <Card>
        <EmptyState
          icon={CalendarDays}
          title="No holidays declared"
          description="Declared holidays and vacations will appear here."
        />
      </Card>
    );
  }

  return (
    <ul className="space-y-2">
      {holidays.map((holiday) => {
        const Icon = holidayIcon(holiday.kind);

        return (
          <li key={holiday.publicId}>
            <Card>
              <div className="flex items-start gap-3 p-3">
                <DateBlock date={holiday.date} />

                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <Icon className="size-4 shrink-0 text-status-ok" aria-hidden="true" />
                    <h3 className="text-sm font-semibold text-gray-900 dark:text-gray-100">
                      {holiday.name}
                    </h3>
                    <Badge tone="idle">{HOLIDAY_KIND_LABEL[holiday.kind] ?? 'Holiday'}</Badge>
                  </div>

                  <p className="mt-0.5 text-xs text-gray-500 dark:text-gray-400">
                    {spanLabel(holiday)}
                  </p>

                  {holiday.note && (
                    <p className="mt-1 text-sm text-gray-700 dark:text-gray-200">{holiday.note}</p>
                  )}

                  <p className="mt-1 flex items-center gap-1.5 text-xs text-gray-500 dark:text-gray-400">
                    <BusIcon className="size-3.5 shrink-0" aria-hidden="true" />
                    {holiday.affectsTransport ? 'No buses that day.' : 'Buses run as normal.'}
                  </p>
                </div>
              </div>
            </Card>
          </li>
        );
      })}
    </ul>
  );
}

/* -------------------------------------------------------------------------- */

function whenLabel(event) {
  const start = new Date(event.startsOn);
  const end = event.endsOn ? new Date(event.endsOn) : null;

  const base =
    end && !isSameDay(start, end)
      ? `${format(start, 'd MMM')} – ${format(end, 'd MMM yyyy')}`
      : format(start, 'EEEE d MMMM yyyy');

  if (!event.startTime) return base;
  return `${base}, ${event.startTime}${event.endTime ? `–${event.endTime}` : ''}`;
}

function spanLabel(holiday) {
  const start = new Date(holiday.date);
  const end = holiday.endDate ? new Date(holiday.endDate) : null;

  return end && !isSameDay(start, end)
    ? `${format(start, 'd MMM')} – ${format(end, 'd MMM yyyy')}`
    : format(start, 'EEEE d MMMM yyyy');
}

export default FamilyCalendarPage;
