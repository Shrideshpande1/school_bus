import { useId, useState } from 'react';
import clsx from 'clsx';
import {
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  LabelList,
  Legend,
  ReferenceLine,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';

import { Card, CardBody, CardHeader, EmptyState } from '../../components/ui/index.js';
import { useTheme } from '../../hooks/useTheme.js';
import { chartTokens, shortDay, minutes, pct } from './chartTheme.js';

/**
 * The chart pieces of the reports screen.
 *
 * Three specs are applied to every chart here and are worth stating once rather
 * than three times:
 *
 *   **A 2px surface-coloured stroke on each stacked segment.** It is not a
 *   border — it is the gap. Two segments of the same column that touch read as
 *   one block however distinct their hues are, and white doing the separating
 *   is what makes a stack legible at the width a phone gives it.
 *
 *   **Bars capped at 24px and the grid drawn only horizontally.** A bar that
 *   fills its slot turns a chart into a wall; a vertical gridline is ink that
 *   carries nothing the axis labels do not.
 *
 *   **Every chart has a figures table behind a toggle.** Partly because a chart
 *   is not readable by a screen reader and this product has an accessibility
 *   rule, and partly because the honest answer to "what exactly was it on the
 *   14th" is a number, not a hover.
 */

/* -------------------------------------------------------------------------- */
/* Shared chrome                                                              */
/* -------------------------------------------------------------------------- */

/**
 * A chart and its figures, sharing one card and one heading.
 *
 * The toggle is per card rather than per screen on purpose: a reader switches
 * to figures for the one series they are arguing about and wants the other
 * charts left alone.
 */
export function ChartCard({ title, description, note, hasData, children, table, action }) {
  const [showFigures, setShowFigures] = useState(false);
  const panelId = useId();

  return (
    <Card>
      <CardHeader
        title={title}
        description={description}
        action={
          <div className="flex items-center gap-3">
            {action}
            {hasData && (
              <button
                type="button"
                onClick={() => setShowFigures((on) => !on)}
                aria-expanded={showFigures}
                aria-controls={panelId}
                className="text-xs text-brand-700 underline underline-offset-2 dark:text-brand-400"
              >
                {showFigures ? 'Show chart' : 'Show figures'}
              </button>
            )}
          </div>
        }
      />
      <CardBody>
        <div id={panelId}>
          {!hasData ? (
            <EmptyState
              title="Nothing in this period"
              description="No trips ran in the dates selected, so there is nothing to measure."
            />
          ) : showFigures ? (
            table
          ) : (
            children
          )}
        </div>
        {hasData && note && (
          <p className="mt-3 text-xs text-gray-500 dark:text-gray-400">{note}</p>
        )}
      </CardBody>
    </Card>
  );
}

/**
 * One tooltip, listing every series at that position.
 *
 * The value leads and the series name follows — the inverse of the legend's
 * hierarchy, because by the time someone is hovering they know which series
 * they are on and want the number. The key beside each row is a short stroke
 * rather than a filled box; at this density a box is data-weight ink doing a
 * label's job.
 */
function SeriesTooltip({ active, payload, label, formatValue = (v) => v }) {
  if (!active || !payload?.length) return null;

  return (
    <div className="rounded border border-gray-200 bg-white px-3 py-2 text-xs shadow-md dark:border-gray-600 dark:bg-gray-900">
      <p className="mb-1 font-medium text-gray-900 dark:text-gray-100">{label}</p>
      <ul className="space-y-0.5">
        {payload.map((row) => (
          <li key={row.dataKey} className="flex items-center gap-2">
            <span
              aria-hidden="true"
              className="inline-block h-0.5 w-3 shrink-0 rounded"
              style={{ backgroundColor: row.color }}
            />
            <span className="font-semibold tabular-nums text-gray-900 dark:text-gray-100">
              {formatValue(row.value)}
            </span>
            <span className="text-gray-500 dark:text-gray-400">{row.name}</span>
          </li>
        ))}
      </ul>
    </div>
  );
}

/** Axis and grid props every chart shares, so none of them drifts. */
const axisProps = (t) => ({
  stroke: t.axis,
  tick: { fill: t.text, fontSize: 11 },
  tickLine: false,
  axisLine: { stroke: t.grid },
});

/* -------------------------------------------------------------------------- */
/* Stacked day chart — attendance and punctuality both use it                 */
/* -------------------------------------------------------------------------- */

/**
 * One column per day, split into the outcomes that day produced.
 *
 * A stacked column rather than three lines because the question is "how did
 * this day divide", and because the days with nothing in them have to read as
 * empty. The server returns every day in the window including the ones nothing
 * ran on; drawing lines through those gaps would slope smoothly across a week
 * of holidays and claim something happened.
 */
export function StackedDayChart({ days, series, ariaLabel }) {
  const { isDark } = useTheme();
  const t = chartTokens(isDark);

  return (
    <div role="img" aria-label={ariaLabel}>
      <ResponsiveContainer width="100%" height={260}>
        <BarChart data={days} margin={{ top: 8, right: 8, bottom: 0, left: -16 }}>
          <CartesianGrid vertical={false} stroke={t.grid} />
          <XAxis dataKey="date" tickFormatter={shortDay} minTickGap={14} {...axisProps(t)} />
          <YAxis allowDecimals={false} {...axisProps(t)} />
          <Tooltip
            cursor={{ fill: t.grid, fillOpacity: 0.35 }}
            labelFormatter={shortDay}
            content={<SeriesTooltip />}
          />
          <Legend
            iconType="rect"
            iconSize={10}
            wrapperStyle={{ fontSize: 12, color: t.text, paddingTop: 8 }}
          />
          {series.map((s, index) => (
            <Bar
              key={s.key}
              dataKey={s.key}
              name={s.label}
              stackId="day"
              fill={t[s.slot]}
              maxBarSize={24}
              /* The gap, not a border — see the note at the top of this file. */
              stroke={t.surface}
              strokeWidth={2}
              /* Rounded only where the stack ends; square where it meets the baseline. */
              radius={index === series.length - 1 ? [4, 4, 0, 0] : 0}
            />
          ))}
        </BarChart>
      </ResponsiveContainer>
    </div>
  );
}

/* -------------------------------------------------------------------------- */
/* Utilisation — ranked horizontal bars, one hue                              */
/* -------------------------------------------------------------------------- */

/**
 * How full each bus ran, largest first.
 *
 * One series, so one hue and no legend: the heading already says what is
 * plotted, and a legend box with a single swatch restates it. Horizontal
 * because fleet numbers are text and a vertical axis gives them room to be read
 * rather than rotated.
 *
 * Buses with no measurable trip in the window are dropped from the chart rather
 * than drawn at zero — a zero-length bar beside real ones reads as "this bus
 * carried nobody", which is a claim the data does not support.
 */
export function UtilisationChart({ buses }) {
  const { isDark } = useTheme();
  const t = chartTokens(isDark);

  const measured = buses.filter((bus) => bus.utilisationRate !== null);
  const height = Math.max(160, measured.length * 38 + 32);

  return (
    <div role="img" aria-label="Average share of seats used, by bus">
      <ResponsiveContainer width="100%" height={height}>
        <BarChart
          layout="vertical"
          data={measured}
          margin={{ top: 4, right: 48, bottom: 4, left: 8 }}
        >
          <CartesianGrid horizontal={false} stroke={t.grid} />
          <XAxis type="number" domain={[0, 100]} unit="%" {...axisProps(t)} />
          <YAxis type="category" dataKey="fleetNumber" width={84} {...axisProps(t)} />
          <Tooltip
            cursor={{ fill: t.grid, fillOpacity: 0.35 }}
            content={<SeriesTooltip formatValue={(v) => `${v}%`} />}
          />
          <Bar
            dataKey="utilisationRate"
            name="Seats used"
            fill={t.neutral}
            maxBarSize={24}
            radius={[0, 4, 4, 0]}
          >
            {/* The value at the tip: the one direct label this chart needs. */}
            <LabelList
              dataKey="utilisationRate"
              position="right"
              formatter={(value) => `${value}%`}
              style={{ fill: t.text, fontSize: 11 }}
            />
          </Bar>
        </BarChart>
      </ResponsiveContainer>
    </div>
  );
}

/* -------------------------------------------------------------------------- */
/* Routes — delay against the timetable, either side of zero                  */
/* -------------------------------------------------------------------------- */

/**
 * Average delay per route, as a bar either side of the timetable.
 *
 * Diverging, because the zero here is real: it is the published departure time,
 * and the two directions away from it are different failures rather than more
 * and less of one. A route that averages four minutes early is not doing better
 * than a route that averages four minutes late — it is leaving children at
 * stops. So the two sides take different hues and the baseline is drawn.
 */
export function RouteDelayChart({ routes }) {
  const { isDark } = useTheme();
  const t = chartTokens(isDark);

  const height = Math.max(160, routes.length * 38 + 32);

  return (
    <div role="img" aria-label="Average minutes late or early against the timetable, by route">
      <ResponsiveContainer width="100%" height={height}>
        <BarChart
          layout="vertical"
          data={routes}
          margin={{ top: 4, right: 64, bottom: 4, left: 8 }}
        >
          <CartesianGrid horizontal={false} stroke={t.grid} />
          <XAxis type="number" {...axisProps(t)} />
          <YAxis type="category" dataKey="routeName" width={120} {...axisProps(t)} />
          <Tooltip
            cursor={{ fill: t.grid, fillOpacity: 0.35 }}
            content={<SeriesTooltip formatValue={minutes} />}
          />
          <ReferenceLine x={0} stroke={t.axis} />
          <Bar dataKey="averageDelayMinutes" name="Average departure" maxBarSize={24} radius={4}>
            {routes.map((route) => (
              <Cell
                key={route.routeId}
                fill={route.averageDelayMinutes > 0 ? t.attention : t.neutral}
              />
            ))}
            <LabelList
              dataKey="averageDelayMinutes"
              position="right"
              formatter={minutes}
              style={{ fill: t.text, fontSize: 11 }}
            />
          </Bar>
        </BarChart>
      </ResponsiveContainer>
    </div>
  );
}

/* -------------------------------------------------------------------------- */
/* Figures tables                                                             */
/* -------------------------------------------------------------------------- */

/** The shared shell, so the four tables on this screen cannot style apart. */
export function FiguresTable({ columns, rows, caption }) {
  return (
    <div className="-mx-4 overflow-x-auto">
      <table className="w-full min-w-[32rem] text-sm">
        <caption className="sr-only">{caption}</caption>
        <thead>
          <tr className="border-b border-gray-200 bg-gray-50 text-left text-xs font-medium text-gray-600 dark:border-gray-700 dark:bg-gray-700/40 dark:text-gray-300">
            {columns.map((column) => (
              <th
                key={column.key}
                scope="col"
                className={clsx('px-4 py-2', column.numeric && 'text-right')}
              >
                {column.label}
              </th>
            ))}
          </tr>
        </thead>
        <tbody className="divide-y divide-gray-100 dark:divide-gray-700">
          {rows.map((row) => (
            <tr key={row.key}>
              {columns.map((column) => (
                <td
                  key={column.key}
                  className={clsx(
                    'px-4 py-2 text-gray-700 dark:text-gray-200',
                    column.numeric && 'text-right tabular-nums',
                  )}
                >
                  {row[column.key]}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

/** Day-by-day figures for either stacked chart. */
export function DayFiguresTable({ days, series, caption }) {
  return (
    <FiguresTable
      caption={caption}
      columns={[
        { key: 'day', label: 'Day' },
        ...series.map((s) => ({ key: s.key, label: s.label, numeric: true })),
      ]}
      rows={days.map((day) => ({
        key: day.date,
        day: shortDay(day.date),
        ...Object.fromEntries(series.map((s) => [s.key, day[s.key]])),
      }))}
    />
  );
}

/** Per-bus figures, including the trips that could not be measured. */
export function UtilisationFiguresTable({ buses }) {
  return (
    <FiguresTable
      caption="Seats used against seats offered, by bus"
      columns={[
        { key: 'bus', label: 'Bus' },
        { key: 'trips', label: 'Trips', numeric: true },
        { key: 'boardings', label: 'Boardings', numeric: true },
        { key: 'seats', label: 'Seats offered', numeric: true },
        { key: 'peak', label: 'Fullest run', numeric: true },
        { key: 'rate', label: 'Seats used', numeric: true },
      ]}
      rows={buses.map((bus) => ({
        key: bus.busId,
        bus: bus.fleetNumber,
        trips:
          bus.measuredTrips === bus.trips
            ? bus.trips
            : `${bus.trips} (${bus.measuredTrips} measured)`,
        boardings: bus.boardings,
        seats: bus.seatsOffered,
        peak: bus.peakAboard,
        rate: pct(bus.utilisationRate),
      }))}
    />
  );
}

export default {
  ChartCard,
  StackedDayChart,
  UtilisationChart,
  RouteDelayChart,
  FiguresTable,
  DayFiguresTable,
  UtilisationFiguresTable,
};
