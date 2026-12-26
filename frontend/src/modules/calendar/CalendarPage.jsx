import { useCallback, useMemo, useState } from 'react';
import { useDispatch } from 'react-redux';
import { format } from 'date-fns';
import { Ban, Bus as BusIcon, CalendarPlus, Pencil, Plus, Undo2 } from 'lucide-react';

import { calendar as calendarApi, classes as classesApi } from '../../api/resources.js';
import { useRecord, useMutation } from '../../hooks/useResource.js';
import { usePermission } from '../../hooks/useAuth.js';
import { addToast } from '../../store/uiSlice.js';
import { PERMISSIONS as P } from '../../constants/permissions.js';
import {
  ActionIcon,
  Badge,
  Button,
  Card,
  CardBody,
  ConfirmDialog,
  EmptyState,
  ErrorState,
  LoadingState,
  Select,
  Tabs,
} from '../../components/ui/index.js';
import { TimetableGrid } from './TimetableGrid.jsx';
import { DateBlock } from './DateBlock.jsx';
import { EventDrawer } from './EventDrawer.jsx';
import { HolidayDrawer } from './HolidayDrawer.jsx';
import { TimetableDrawer } from './TimetableDrawer.jsx';
import {
  eventIcon,
  holidayIcon,
  EVENT_KIND_LABEL,
  EVENT_KIND_TONE,
  HOLIDAY_KIND_LABEL,
} from './calendarLook.js';

/**
 * The school calendar.
 *
 * Three tabs because there are three things, not three views of one: a
 * timetable is a week that repeats, an event is a dated thing, a holiday is a
 * day the school is shut. They sit on one screen because the people who
 * maintain them are the same people, and because a holiday and an event on
 * the same day is a mistake worth seeing (`SC-26`, `SC-27`, `SC-31`).
 *
 * A teacher reaches the same screen. They see all three tabs, because a
 * teacher needs the holidays and the events as much as anybody — what they do
 * not get is the buttons: publishing is narrowed by the server to their own
 * classes, and declaring a holiday is not theirs at all.
 */
const PANEL_ID = 'calendar-panel';

export function CalendarPage() {
  const { can } = usePermission();

  const tabs = useMemo(
    () =>
      [
        can(P.TIMETABLE_VIEW) && { value: 'timetables', label: 'Timetables' },
        can(P.EVENT_VIEW) && { value: 'events', label: 'Events' },
        can(P.EVENT_VIEW) && { value: 'holidays', label: 'Holidays' },
      ].filter(Boolean),
    [can],
  );

  const [tab, setTab] = useState(() => tabs[0]?.value);
  const active = tabs.some((t) => t.value === tab) ? tab : tabs[0]?.value;

  if (!active) return null;

  return (
    <div className="space-y-4">
      <Tabs tabs={tabs} value={active} onChange={setTab} label="Calendar sections" panelId={PANEL_ID} />

      <div id={PANEL_ID} role="tabpanel" aria-labelledby={`tab-${active}`} tabIndex={-1}>
        {active === 'timetables' && <TimetablesTab />}
        {active === 'events' && <EventsTab />}
        {active === 'holidays' && <HolidaysTab />}
      </div>
    </div>
  );
}

/* -------------------------------------------------------------------------- */
/* Timetables                                                                 */
/* -------------------------------------------------------------------------- */

function TimetablesTab() {
  const { can } = usePermission();
  const [editing, setEditing] = useState(null);
  const [options, setOptions] = useState([]);

  const fetcher = useCallback(async () => {
    const [timetables, classList] = await Promise.all([
      calendarApi.timetables(),
      classesApi.list({ limit: 100, sort: 'level' }).catch(() => ({ data: [] })),
    ]);
    setOptions(classList.data ?? []);
    return timetables;
  }, []);

  const { data, loading, error, reload } = useRecord(fetcher, 'timetables');

  if (loading) return <LoadingState label="Loading timetables…" />;
  if (error) return <ErrorState error={error} onRetry={reload} />;

  const items = data ?? [];
  const published = new Set(items.map((t) => String(t.classId?._id ?? t.classId)));
  const withoutOne = options.filter((c) => !published.has(String(c._id)));

  return (
    <div className="space-y-3">
      {can(P.TIMETABLE_PUBLISH) && (
        <div className="flex flex-wrap items-center justify-between gap-2">
          <p className="text-sm text-gray-500 dark:text-gray-400">
            {items.length === 0
              ? 'No timetable published yet.'
              : `${items.length} ${items.length === 1 ? 'class has' : 'classes have'} a published timetable.`}
            {withoutOne.length > 0 && ` ${withoutOne.length} still without one.`}
          </p>
          <Button size="sm" icon={Plus} onClick={() => setEditing({ classId: '' })}>
            Publish a timetable
          </Button>
        </div>
      )}

      {items.length === 0 ? (
        <Card>
          <EmptyState
            icon={CalendarPlus}
            title="No timetables yet"
            description="A class teacher publishes their own class's week; the office can publish or correct any of them."
          />
        </Card>
      ) : (
        <ul className="space-y-3">
          {items.map((timetable) => (
            <li key={timetable.publicId}>
              <Card>
                <CardBody className="space-y-3">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="min-w-0">
                      <h3 className="text-sm font-semibold text-gray-900 dark:text-gray-100">
                        Class {timetable.classId?.name ?? '—'}
                      </h3>
                      <p className="text-xs text-gray-500 dark:text-gray-400">
                        Version {timetable.version}
                        {timetable.authorName ? ` · ${timetable.authorName}` : ''}
                        {timetable.publishedAt
                          ? ` · ${format(new Date(timetable.publishedAt), 'd MMM yyyy')}`
                          : ''}
                      </p>
                      {timetable.changeNote && (
                        <p className="mt-0.5 text-xs italic text-gray-500 dark:text-gray-400">
                          “{timetable.changeNote}”
                        </p>
                      )}
                    </div>

                    {can(P.TIMETABLE_PUBLISH) && (
                      <Button
                        size="sm"
                        variant="secondary"
                        onClick={() =>
                          setEditing({
                            classId: String(timetable.classId?._id ?? timetable.classId),
                            periods: timetable.periods,
                          })
                        }
                      >
                        Publish a revision
                      </Button>
                    )}
                  </div>

                  <TimetableGrid periods={timetable.periods} />
                </CardBody>
              </Card>
            </li>
          ))}
        </ul>
      )}

      {editing && (
        <TimetableDrawer
          initial={editing}
          classes={options}
          onClose={() => setEditing(null)}
          onSaved={() => {
            setEditing(null);
            reload();
          }}
        />
      )}
    </div>
  );
}

/* -------------------------------------------------------------------------- */
/* Events                                                                     */
/* -------------------------------------------------------------------------- */

function EventsTab() {
  const dispatch = useDispatch();
  const { can } = usePermission();
  const [composing, setComposing] = useState(null);
  const [cancelling, setCancelling] = useState(null);

  const fetcher = useCallback(() => calendarApi.events(), []);
  const { data, loading, error, reload } = useRecord(fetcher, 'events');
  const cancel = useMutation((id) => calendarApi.cancelEvent(id));

  const confirmCancel = async () => {
    const result = await cancel.run(cancelling.publicId);
    dispatch(
      addToast(
        result.ok
          ? { message: `${cancelling.title} cancelled.`, variant: 'success' }
          : { message: result.error.message, variant: 'error' },
      ),
    );
    if (result.ok) {
      setCancelling(null);
      reload();
    }
  };

  if (loading) return <LoadingState label="Loading events…" />;
  if (error) return <ErrorState error={error} onRetry={reload} />;

  const items = data ?? [];

  return (
    <div className="space-y-3">
      {can(P.EVENT_MANAGE) && (
        <div className="flex justify-end">
          <Button size="sm" icon={Plus} onClick={() => setComposing({})}>
            Add an event
          </Button>
        </div>
      )}

      {items.length === 0 ? (
        <Card>
          <EmptyState
            icon={CalendarPlus}
            title="Nothing on the calendar"
            description="Annual day, sports day, a parents' meeting — anything dated that parents should be able to look up rather than search an inbox for."
          />
        </Card>
      ) : (
        <ul className="space-y-2">
          {items.map((event) => {
            const Icon = eventIcon(event.kind);

            return (
              <li key={event.publicId}>
                <Card>
                  <div className="flex items-start gap-3 p-3">
                    <DateBlock date={event.startsOn} />

                    <span className="mt-0.5 grid size-8 shrink-0 place-items-center rounded-lg bg-brand-50 text-brand-600 dark:bg-brand-900/40 dark:text-brand-300">
                      <Icon className="size-4" aria-hidden="true" />
                    </span>

                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <h3 className="text-sm font-semibold text-gray-900 dark:text-gray-100">
                          {event.title}
                        </h3>
                        <Badge tone={EVENT_KIND_TONE[event.kind] ?? 'idle'}>
                          {EVENT_KIND_LABEL[event.kind] ?? 'Event'}
                        </Badge>
                        {event.affectsTransport && (
                          <Badge tone="warn">
                            <BusIcon className="size-3" aria-hidden="true" />
                            Transport changes
                          </Badge>
                        )}
                      </div>

                      <p className="mt-0.5 text-xs text-gray-500 dark:text-gray-400">
                        {whenLabel(event)}
                        {event.venue ? ` · ${event.venue}` : ''}
                        {event.classIds?.length
                          ? ` · ${event.classIds.map((c) => `Class ${c.name}`).join(', ')}`
                          : ' · Whole school'}
                      </p>

                      {event.description && (
                        <p className="mt-1 whitespace-pre-line text-sm text-gray-700 dark:text-gray-200">
                          {event.description}
                        </p>
                      )}

                      {event.transportNote && (
                        <p className="mt-1 text-sm text-status-warn">{event.transportNote}</p>
                      )}
                    </div>

                    {can(P.EVENT_MANAGE) && (
                      <div className="flex shrink-0 items-center gap-0.5">
                        <ActionIcon
                          intent="edit"
                          icon={Pencil}
                          label={`Edit ${event.title}`}
                          onClick={() => setComposing(event)}
                        />
                        <ActionIcon
                          intent="delete"
                          icon={Ban}
                          label={`Cancel ${event.title}`}
                          onClick={() => setCancelling(event)}
                        />
                      </div>
                    )}
                  </div>
                </Card>
              </li>
            );
          })}
        </ul>
      )}

      {composing && (
        <EventDrawer
          event={composing.publicId ? composing : undefined}
          onClose={() => setComposing(null)}
          onSaved={() => {
            setComposing(null);
            reload();
          }}
        />
      )}

      <ConfirmDialog
        open={Boolean(cancelling)}
        onClose={() => setCancelling(null)}
        onConfirm={confirmCancel}
        loading={cancel.loading}
        title="Cancel this event?"
        message={
          cancelling
            ? `“${cancelling.title}” comes off every calendar it is on, including the parents'. It is kept rather than deleted, so it can be put back by the office.`
            : ''
        }
        confirmLabel="Cancel the event"
        cancelLabel="Keep it"
      />
    </div>
  );
}

/* -------------------------------------------------------------------------- */
/* Holidays                                                                   */
/* -------------------------------------------------------------------------- */

function HolidaysTab() {
  const dispatch = useDispatch();
  const { can } = usePermission();
  const [declaring, setDeclaring] = useState(null);
  const [withdrawing, setWithdrawing] = useState(null);

  const fetcher = useCallback(() => calendarApi.holidays(), []);
  const { data, loading, error, reload } = useRecord(fetcher, 'holidays');
  const withdraw = useMutation((id) => calendarApi.withdrawHoliday(id));

  const confirmWithdraw = async () => {
    const result = await withdraw.run(withdrawing.publicId);
    dispatch(
      addToast(
        result.ok
          ? { message: `${withdrawing.name} withdrawn.`, variant: 'success' }
          : { message: result.error.message, variant: 'error' },
      ),
    );
    if (result.ok) {
      setWithdrawing(null);
      reload();
    }
  };

  if (loading) return <LoadingState label="Loading holidays…" />;
  if (error) return <ErrorState error={error} onRetry={reload} />;

  const items = data ?? [];

  return (
    <div className="space-y-3">
      {can(P.HOLIDAY_MANAGE) && (
        <div className="flex flex-wrap items-center justify-between gap-2">
          <p className="text-sm text-gray-500 dark:text-gray-400">
            A holiday stops the trip generator unless you say otherwise.
          </p>
          <Button size="sm" icon={Plus} onClick={() => setDeclaring({})}>
            Declare a holiday
          </Button>
        </div>
      )}

      {items.length === 0 ? (
        <Card>
          <EmptyState
            icon={CalendarPlus}
            title="No holidays declared"
            description="Declaring one keeps the buses off the road and puts the day on every parent's calendar."
          />
        </Card>
      ) : (
        <ul className="space-y-2">
          {items.map((holiday) => {
            const Icon = holidayIcon(holiday.kind);

            return (
              <li key={holiday.publicId}>
                <Card>
                  <div className="flex items-start gap-3 p-3">
                    <DateBlock date={holiday.date} />

                    <span className="mt-0.5 grid size-8 shrink-0 place-items-center rounded-lg bg-status-ok-bg text-status-ok">
                      <Icon className="size-4" aria-hidden="true" />
                    </span>

                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <h3 className="text-sm font-semibold text-gray-900 dark:text-gray-100">
                          {holiday.name}
                        </h3>
                        <Badge tone="idle">{HOLIDAY_KIND_LABEL[holiday.kind] ?? 'Holiday'}</Badge>
                        <Badge tone={holiday.affectsTransport ? 'warn' : 'ok'}>
                          <BusIcon className="size-3" aria-hidden="true" />
                          {holiday.affectsTransport ? 'No buses' : 'Buses run'}
                        </Badge>
                      </div>

                      <p className="mt-0.5 text-xs text-gray-500 dark:text-gray-400">
                        {holiday.endDate
                          ? `${format(new Date(holiday.date), 'd MMM')} – ${format(new Date(holiday.endDate), 'd MMM yyyy')}`
                          : format(new Date(holiday.date), 'EEEE d MMMM yyyy')}
                      </p>

                      {holiday.note && (
                        <p className="mt-1 text-sm text-gray-700 dark:text-gray-200">{holiday.note}</p>
                      )}
                    </div>

                    {can(P.HOLIDAY_MANAGE) && (
                      <ActionIcon
                        intent="flag"
                        icon={Undo2}
                        label={`Withdraw ${holiday.name}`}
                        onClick={() => setWithdrawing(holiday)}
                      />
                    )}
                  </div>
                </Card>
              </li>
            );
          })}
        </ul>
      )}

      {declaring && (
        <HolidayDrawer
          onClose={() => setDeclaring(null)}
          onSaved={() => {
            setDeclaring(null);
            reload();
          }}
        />
      )}

      <ConfirmDialog
        open={Boolean(withdrawing)}
        onClose={() => setWithdrawing(null)}
        onConfirm={confirmWithdraw}
        loading={withdraw.loading}
        title="Withdraw this holiday?"
        message={
          withdrawing
            ? `The school is open on ${withdrawing.name} again and the buses run. Trips already created for that day are not affected.`
            : ''
        }
        confirmLabel="Withdraw it"
        cancelLabel="Keep it"
      />
    </div>
  );
}

/* -------------------------------------------------------------------------- */

function whenLabel(event) {
  const start = new Date(event.startsOn);
  const base = event.endsOn
    ? `${format(start, 'd MMM')} – ${format(new Date(event.endsOn), 'd MMM yyyy')}`
    : format(start, 'EEEE d MMMM yyyy');

  if (!event.startTime) return base;
  return `${base}, ${event.startTime}${event.endTime ? `–${event.endTime}` : ''}`;
}

export default CalendarPage;
