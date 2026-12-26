import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import clsx from 'clsx';
import { Bus as BusIcon, CheckCircle2, Clock, Users } from 'lucide-react';

import { reports as reportsApi } from '../../api/resources.js';
import { normalizeError } from '../../api/client.js';
import {
  Alert,
  ErrorState,
  Field,
  Input,
  LoadingState,
  PageHeader,
  StatCard,
} from '../../components/ui/index.js';
import {
  ChartCard,
  DayFiguresTable,
  FiguresTable,
  RouteDelayChart,
  StackedDayChart,
  UtilisationChart,
  UtilisationFiguresTable,
} from './ReportCharts.jsx';
import { ATTENDANCE_SERIES, PUNCTUALITY_SERIES, minutes, pct } from './chartTheme.js';

/**
 * Reports (`SC-18`, `TM-07`).
 *
 * `reports.view` has existed since M1 and enforced nothing, and until M12 the
 * three fields a report would have to read were a field nothing wrote
 * (`Trip.delayMinutes`), a field that changed retrospectively (`Bus.capacity`)
 * and a field that did not exist (`TripStudent.serviceDate`). Those were fixed
 * first, because a chart drawn over a field nothing writes is worse than no
 * chart: an empty chart asks a question, and a flat line of zeros answers one
 * incorrectly.
 *
 * What this screen refuses to do is the point of it. Where a number cannot be
 * measured it says so rather than drawing a zero — a trip whose route publishes
 * no timetable is not a punctual trip, and a trip from before the capacity
 * snapshot is not a bus that ran empty. Both are *unmeasured*, both are counted
 * and named, and neither is quietly folded into a success.
 *
 * One window across the whole screen, chosen in one row at the top. Four
 * requests go out together for exactly that window, so the stat tiles and the
 * charts can never disagree about which days they are describing.
 */

const DAY_MS = 86_400_000;

/** "2026-10-02", the form the API takes and the one `<input type="date">` gives. */
const isoDay = (date) => new Date(date).toISOString().slice(0, 10);

const daysAgo = (n) => isoDay(new Date(Date.now() - n * DAY_MS));

/**
 * The presets, before the custom range.
 *
 * Nobody fights a calendar grid for "the last thirty days". The custom fields
 * sit beside them for the one case the presets cannot answer — a specific term,
 * or the fortnight somebody is writing a report about.
 */
const PRESETS = [
  { id: '7', label: 'Last 7 days', days: 7 },
  { id: '28', label: 'Last 28 days', days: 28 },
  { id: '90', label: 'Last 90 days', days: 90 },
];

export function ReportsPage() {
  const [preset, setPreset] = useState('28');
  const [custom, setCustom] = useState({ from: daysAgo(27), to: isoDay(new Date()) });

  const range = useMemo(() => {
    if (preset === 'custom') return { from: custom.from, to: custom.to };
    const days = PRESETS.find((p) => p.id === preset).days;
    return { from: daysAgo(days - 1), to: isoDay(new Date()) };
  }, [preset, custom]);

  const { data, error, loading, refreshing, reload } = useReports(range);

  if (loading) return <LoadingState label="Building reports…" />;
  if (error && !data) return <ErrorState error={error} onRetry={reload} />;
  if (!data) return null;

  const { overview, attendance, punctuality, utilisation } = data;

  return (
    <div className="space-y-4">
      <PageHeader
        title="Reports"
        description="Attendance, punctuality and how full the buses ran."
      />

      {/* Filters: one row, above everything they scope. */}
      <RangePicker
        preset={preset}
        custom={custom}
        onPreset={setPreset}
        onCustom={(patch) => {
          setCustom((c) => ({ ...c, ...patch }));
          setPreset('custom');
        }}
      />

      {error && (
        <Alert variant="warning" title="Showing the last figures that loaded">
          {error.message}
        </Alert>
      )}

      {/*
        A refetch holds the previous render at reduced opacity rather than
        collapsing to a skeleton. Changing the range should move the numbers,
        not the page.
      */}
      <div className={clsx('space-y-4 transition-opacity', refreshing && 'opacity-60')}>
        <HeadlineFigures overview={overview} />

        <ChartCard
          title="Attendance"
          description="Every child expected on a manifest, by the day they were expected."
          hasData={attendance.totals.expected > 0}
          note={
            attendance.totals.unmarked > 0
              ? `${attendance.totals.unmarked} manifest rows were never marked either way. A child nobody recorded is not the same as a child marked absent — a rising orange band usually means the crew app is not being used rather than that attendance is falling.`
              : 'Every child on every manifest was marked one way or the other.'
          }
          table={
            <DayFiguresTable
              days={attendance.days}
              series={ATTENDANCE_SERIES}
              caption="Children travelled, marked absent and never marked, by day"
            />
          }
        >
          <StackedDayChart
            days={attendance.days}
            series={ATTENDANCE_SERIES}
            ariaLabel="Children travelled, marked absent and never marked, by day"
          />
        </ChartCard>

        <ChartCard
          title="Punctuality"
          description={`Measured against each route's published departure. Within ${punctuality.graceMinutes} minutes counts as on time.`}
          hasData={punctuality.days.some((day) => day.trips > 0)}
          note={punctualityNote(punctuality)}
          table={
            <DayFiguresTable
              days={punctuality.days}
              series={PUNCTUALITY_SERIES}
              caption="Trips on time, left early and late, by day"
            />
          }
        >
          <StackedDayChart
            days={punctuality.days}
            series={PUNCTUALITY_SERIES}
            ariaLabel="Trips on time, left early and late, by day"
          />
        </ChartCard>

        <ChartCard
          title="Departure by route"
          description="Average minutes either side of the timetable. A route that is late every morning needs its timetable changed, not its driver spoken to."
          hasData={punctuality.routes.length > 0}
          note="Early and late are drawn apart because they are different failures: a bus that leaves early strands a child who reached the stop at the printed time."
          table={
            <FiguresTable
              caption="Punctuality by route"
              columns={[
                { key: 'route', label: 'Route' },
                { key: 'trips', label: 'Trips', numeric: true },
                { key: 'onTime', label: 'On time', numeric: true },
                { key: 'late', label: 'Late', numeric: true },
                { key: 'early', label: 'Early', numeric: true },
                { key: 'average', label: 'Average', numeric: true },
                { key: 'worst', label: 'Worst', numeric: true },
              ]}
              rows={punctuality.routes.map((route) => ({
                key: route.routeId,
                route: route.routeName,
                trips: route.trips,
                onTime: `${route.onTime} (${pct(route.onTimeRate)})`,
                late: route.late,
                early: route.early,
                average: minutes(route.averageDelayMinutes),
                worst: minutes(route.worstDelayMinutes),
              }))}
            />
          }
        >
          <RouteDelayChart routes={punctuality.routes} />
        </ChartCard>

        <ChartCard
          title="Seat usage"
          description="Children carried against the seats each bus had on the day it ran."
          hasData={utilisation.buses.length > 0}
          note={utilisationNote(utilisation)}
          table={<UtilisationFiguresTable buses={utilisation.buses} />}
        >
          <UtilisationChart buses={utilisation.buses} />
        </ChartCard>
      </div>
    </div>
  );
}

/* -------------------------------------------------------------------------- */

/**
 * The headline row.
 *
 * Four tiles, in the order the question is actually asked: did the trips run,
 * did they leave on time, how many children moved, and — last and loudest when
 * it is not zero — did any trip finish with a child still aboard.
 */
function HeadlineFigures({ overview }) {
  const overrides = overview.safety.reconciliationOverrides;

  return (
    <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
      <StatCard
        label="Trips run"
        value={overview.trips.total}
        icon={BusIcon}
        hint={`${overview.trips.completed} completed · ${overview.trips.cancelled} cancelled`}
      />
      <StatCard
        label="Left on time"
        value={overview.punctuality ? pct(overview.punctuality.onTimeRate) : '—'}
        tone={onTimeTone(overview.punctuality?.onTimeRate)}
        icon={Clock}
        hint={
          overview.punctuality
            ? `over ${overview.punctuality.measuredTrips} trips with a timetable`
            : 'no route in this period published a timetable'
        }
      />
      <StatCard
        label="Children carried"
        value={overview.students.distinctStudents}
        icon={Users}
        hint={`${overview.students.boardings} boardings`}
      />
      <StatCard
        label="Reconciliation overrides"
        value={overrides}
        tone={overrides > 0 ? 'danger' : 'ok'}
        icon={CheckCircle2}
        hint={
          overrides > 0
            ? `${overview.safety.studentsUnaccountedFor} child(ren) unaccounted for`
            : 'every trip finished with everyone accounted for'
        }
      />
    </div>
  );
}

/** Green above four fifths, amber above half, red below. */
const onTimeTone = (rate) => {
  if (rate === null || rate === undefined) return 'idle';
  if (rate >= 80) return 'ok';
  return rate >= 50 ? 'warn' : 'danger';
};

/** Say how much of the period could not be measured, when any of it could not. */
function punctualityNote(punctuality) {
  if (punctuality.unmeasuredTrips === 0) return null;
  return `${punctuality.unmeasuredTrips} trip(s) are not counted here: their route publishes no departure time, so there is nothing to be late against. They are excluded rather than counted as punctual.`;
}

function utilisationNote(utilisation) {
  const { unmeasuredTrips, trips } = utilisation.totals;
  if (unmeasuredTrips === 0) return null;
  return `Measured over ${trips - unmeasuredTrips} of ${trips} trips. The rest were run before the seat count was recorded on the trip, and using today's capacity for them would restate the past rather than measure it.`;
}

/* -------------------------------------------------------------------------- */

/** Presets first, custom range behind them. */
function RangePicker({ preset, custom, onPreset, onCustom }) {
  return (
    <div className="flex flex-wrap items-end gap-3">
      <div className="flex flex-wrap gap-1" role="group" aria-label="Reporting period">
        {PRESETS.map((option) => (
          <button
            key={option.id}
            type="button"
            aria-pressed={preset === option.id}
            onClick={() => onPreset(option.id)}
            className={clsx(
              'rounded border px-3 py-1.5 text-sm transition-colors',
              preset === option.id
                ? 'border-brand-600 bg-brand-600 text-white'
                : 'border-gray-300 bg-white text-gray-700 hover:bg-gray-50 dark:border-gray-600 dark:bg-gray-800 dark:text-gray-200 dark:hover:bg-gray-700',
            )}
          >
            {option.label}
          </button>
        ))}
      </div>

      <div className="flex flex-wrap items-end gap-2">
        <Field label="From" htmlFor="report-from">
          <Input
            id="report-from"
            type="date"
            value={custom.from}
            max={custom.to}
            onChange={(event) => onCustom({ from: event.target.value })}
          />
        </Field>
        <Field label="To" htmlFor="report-to">
          <Input
            id="report-to"
            type="date"
            value={custom.to}
            min={custom.from}
            onChange={(event) => onCustom({ to: event.target.value })}
          />
        </Field>
      </div>
    </div>
  );
}

/* -------------------------------------------------------------------------- */

/**
 * The four reports, for one window.
 *
 * Not `useRecord`, for one reason: that hook clears its data while the next
 * request is in flight, and this screen must keep the chart it is showing while
 * the range changes under it. So the last good answer is held, `refreshing`
 * says a newer one is coming, and a failed refetch leaves the previous figures
 * on screen behind a warning rather than replacing a page of charts with an
 * error — the numbers already read are still true of the window they described.
 */
function useReports({ from, to }) {
  const [state, setState] = useState({ data: null, error: null, loading: true, refreshing: false });
  const requestId = useRef(0);

  const load = useCallback(async () => {
    const id = (requestId.current += 1);
    setState((s) => ({ ...s, loading: s.data === null, refreshing: s.data !== null, error: null }));

    try {
      const [overview, attendance, punctuality, utilisation] = await Promise.all([
        reportsApi.overview({ from, to }),
        reportsApi.attendance({ from, to }),
        reportsApi.punctuality({ from, to }),
        reportsApi.utilisation({ from, to }),
      ]);

      if (id !== requestId.current) return;
      setState({
        data: { overview, attendance, punctuality, utilisation },
        error: null,
        loading: false,
        refreshing: false,
      });
    } catch (err) {
      if (id !== requestId.current) return;
      setState((s) => ({ ...s, error: normalizeError(err), loading: false, refreshing: false }));
    }
  }, [from, to]);

  useEffect(() => {
    load();
  }, [load]);

  return { ...state, reload: load };
}

export default ReportsPage;
