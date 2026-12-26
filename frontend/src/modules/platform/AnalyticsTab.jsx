import { useCallback, useState } from 'react';
import {
  Area,
  AreaChart,
  Bar,
  BarChart,
  CartesianGrid,
  Line,
  LineChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';

import { platform as platformApi } from '../../api/resources.js';
import { useRecord } from '../../hooks/useResource.js';
import { useTheme } from '../../hooks/useTheme.js';
import {
  Alert,
  Badge,
  Card,
  CardBody,
  CardHeader,
  ErrorState,
  LoadingState,
  Select,
} from '../../components/ui/index.js';
import { ChartCard, FiguresTable } from '../reports/ReportCharts.jsx';
import { chartTokens, shortDay } from '../reports/chartTheme.js';
import { formatPaise } from '../billing/billingLook.js';

/**
 * Platform analytics (`SA-12`).
 *
 * The platform's own questions, which are not a school's. A school asks
 * whether its buses ran on time; the platform asks whether the business is
 * growing, whether anybody is about to churn, and which tenants are carrying
 * the load.
 *
 * ## Why this reuses the reports chart kit rather than bringing its own
 *
 * `modules/reports/chartTheme.js` carries a palette that was checked against
 * three kinds of colour blindness in both themes, and `ChartCard` gives every
 * chart a figures table behind a toggle — which is what makes these screens
 * readable to somebody using a screen reader, and what makes "what exactly
 * was it on the 14th" answerable with a number instead of a hover. A second
 * palette here would drift from that one within a milestone and quietly lose
 * both properties.
 *
 * ## The quiet-schools list is the point of the screen
 *
 * Everything else here is a number somebody could eventually find elsewhere.
 * A tenant with children on the roll and no buses running has usually stopped
 * using the product, and nobody finds that out from a billing report until
 * the renewal — by which time the conversation is about a refund rather than
 * about what went wrong.
 */
const WINDOWS = [
  { value: '7', label: 'Last 7 days' },
  { value: '30', label: 'Last 30 days' },
  { value: '90', label: 'Last 90 days' },
];

const DAY_MS = 24 * 60 * 60 * 1000;

export function AnalyticsTab() {
  const [days, setDays] = useState('30');
  const from = new Date(Date.now() - (Number(days) - 1) * DAY_MS).toISOString();

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between gap-3">
        <p className="text-sm text-gray-600 dark:text-gray-300">
          Every school added together. These are the only figures in the product that cross a
          tenant boundary.
        </p>

        <Select
          value={days}
          onChange={(e) => setDays(e.target.value)}
          options={WINDOWS}
          aria-label="Period"
        />
      </div>

      <GrowthCard from={from} />
      <OperationsCard from={from} />
      <RevenueCard from={from} />
      <TenantsCard from={from} />
      <HealthCard from={from} />
    </div>
  );
}

/* -------------------------------------------------------------------------- */

/** Each card loads on its own, so one slow aggregation does not hold the rest. */
function useAnalytics(fetch, key) {
  const fetcher = useCallback(() => fetch(), [fetch]);
  return useRecord(fetcher, key);
}

/* -------------------------------------------------------------------------- */
/* Growth                                                                     */
/* -------------------------------------------------------------------------- */

function GrowthCard({ from }) {
  const { isDark } = useTheme();
  const t = chartTokens(isDark);

  const fetch = useCallback(() => platformApi.growthAnalytics({ from }), [from]);
  const state = useAnalytics(fetch, `growth-${from}`);

  if (state.loading) return <LoadingState label="Loading growth…" />;
  if (state.error) return <ErrorState error={state.error} onRetry={state.reload} />;
  if (!state.data) return null;

  const { series, added, startedAt } = state.data;

  return (
    <ChartCard
      title="Schools"
      description={`${added} added in this period · ${startedAt + added} in total`}
      hasData={series.length > 0}
      note="The running total carries the schools that already existed, so the line starts where the business actually was rather than at zero."
      table={
        <FiguresTable
          caption="Schools added per day"
          columns={[
            { key: 'date', label: 'Day' },
            { key: 'added', label: 'Added', numeric: true },
            { key: 'total', label: 'Total', numeric: true },
          ]}
          rows={series.map((r) => ({ key: r.date, date: shortDay(r.date), added: r.added, total: r.total }))}
        />
      }
    >
      <div role="img" aria-label="Total schools over time">
        <ResponsiveContainer width="100%" height={220}>
          <AreaChart data={series} margin={{ top: 8, right: 8, bottom: 0, left: -16 }}>
            <CartesianGrid vertical={false} stroke={t.grid} />
            <XAxis dataKey="date" tickFormatter={shortDay} minTickGap={16} {...axis(t)} />
            <YAxis allowDecimals={false} {...axis(t)} />
            <Tooltip labelFormatter={shortDay} contentStyle={tooltipStyle(t)} />
            <Area
              type="monotone"
              dataKey="total"
              name="Schools"
              stroke={t.neutral}
              fill={t.neutral}
              fillOpacity={0.15}
              strokeWidth={2}
            />
          </AreaChart>
        </ResponsiveContainer>
      </div>
    </ChartCard>
  );
}

/* -------------------------------------------------------------------------- */
/* Operations                                                                 */
/* -------------------------------------------------------------------------- */

function OperationsCard({ from }) {
  const { isDark } = useTheme();
  const t = chartTokens(isDark);

  const fetch = useCallback(() => platformApi.operationsAnalytics({ from }), [from]);
  const state = useAnalytics(fetch, `ops-${from}`);

  if (state.loading) return <LoadingState label="Loading operations…" />;
  if (state.error) return <ErrorState error={state.error} onRetry={state.reload} />;
  if (!state.data) return null;

  const { series, totals } = state.data;

  return (
    <ChartCard
      title="Buses on the road"
      description={`${totals.trips} trips · ${totals.boardings} boardings across every school`}
      hasData={totals.trips > 0 || totals.boardings > 0}
      /*
        Both series on one chart deliberately: trips with no boardings is a
        fleet running empty, and boardings without trips is impossible and
        means something is wrong with the data rather than with the buses.
      */
      note="Trips and boardings are drawn together because the gap between them is the interesting part."
      table={
        <FiguresTable
          caption="Trips and boardings per day"
          columns={[
            { key: 'date', label: 'Day' },
            { key: 'trips', label: 'Trips', numeric: true },
            { key: 'completed', label: 'Completed', numeric: true },
            { key: 'cancelled', label: 'Cancelled', numeric: true },
            { key: 'boardings', label: 'Boardings', numeric: true },
          ]}
          rows={series.map((r) => ({ ...r, key: r.date, date: shortDay(r.date) }))}
        />
      }
    >
      <div role="img" aria-label="Trips and boardings per day across every school">
        <ResponsiveContainer width="100%" height={240}>
          <LineChart data={series} margin={{ top: 8, right: 8, bottom: 0, left: -16 }}>
            <CartesianGrid vertical={false} stroke={t.grid} />
            <XAxis dataKey="date" tickFormatter={shortDay} minTickGap={16} {...axis(t)} />
            <YAxis allowDecimals={false} {...axis(t)} />
            <Tooltip labelFormatter={shortDay} contentStyle={tooltipStyle(t)} />
            <Line
              type="monotone"
              dataKey="trips"
              name="Trips"
              stroke={t.neutral}
              strokeWidth={2}
              dot={false}
            />
            <Line
              type="monotone"
              dataKey="boardings"
              name="Boardings"
              stroke={t.good}
              strokeWidth={2}
              dot={false}
            />
          </LineChart>
        </ResponsiveContainer>
      </div>
    </ChartCard>
  );
}

/* -------------------------------------------------------------------------- */
/* Revenue                                                                    */
/* -------------------------------------------------------------------------- */

function RevenueCard({ from }) {
  const { isDark } = useTheme();
  const t = chartTokens(isDark);

  const fetch = useCallback(() => platformApi.revenueAnalytics({ from }), [from]);
  const state = useAnalytics(fetch, `rev-${from}`);

  if (state.loading) return <LoadingState label="Loading revenue…" />;
  if (state.error) return <ErrorState error={state.error} onRetry={state.reload} />;
  if (!state.data) return null;

  const { series, confirmedPaise, payments, packages, liveSubscriptions } = state.data;

  return (
    <div className="space-y-3">
      <ChartCard
        title="Money received"
        description={`${formatPaise(confirmedPaise)} from ${payments} ${payments === 1 ? 'payment' : 'payments'}`}
        hasData={payments > 0}
        /*
          Said on the screen because it is the difference between this figure
          and the one a school would quote. `CLAUDE.md`: a tenant never
          confirms its own payment.
        */
        note="Confirmed payments only. A transfer a school has declared but nobody has matched to a bank statement is not counted here."
        table={
          <FiguresTable
            caption="Payments confirmed per day"
            columns={[
              { key: 'date', label: 'Day' },
              { key: 'payments', label: 'Payments', numeric: true },
              { key: 'amount', label: 'Amount', numeric: true },
            ]}
            rows={series.map((r) => ({
              key: r.date,
              date: shortDay(r.date),
              payments: r.payments,
              amount: formatPaise(r.paise),
            }))}
          />
        }
      >
        <div role="img" aria-label="Payments confirmed per day">
          <ResponsiveContainer width="100%" height={220}>
            <BarChart data={series} margin={{ top: 8, right: 8, bottom: 0, left: -16 }}>
              <CartesianGrid vertical={false} stroke={t.grid} />
              <XAxis dataKey="date" tickFormatter={shortDay} minTickGap={16} {...axis(t)} />
              <YAxis
                {...axis(t)}
                tickFormatter={(paise) => formatPaise(paise).replace(/\.00$/, '')}
                width={72}
              />
              <Tooltip
                labelFormatter={shortDay}
                formatter={(paise) => formatPaise(paise)}
                contentStyle={tooltipStyle(t)}
              />
              <Bar dataKey="paise" name="Received" fill={t.good} maxBarSize={24} radius={[4, 4, 0, 0]} />
            </BarChart>
          </ResponsiveContainer>
        </div>
      </ChartCard>

      <Card>
        <CardHeader
          title="What schools are on"
          description={`${liveSubscriptions} live ${liveSubscriptions === 1 ? 'subscription' : 'subscriptions'}`}
        />
        <CardBody className="p-0">
          {packages.length === 0 ? (
            <p className="px-4 py-6 text-center text-sm text-gray-500 dark:text-gray-400">
              Nothing has been sold yet.
            </p>
          ) : (
            <ul className="divide-y divide-gray-100 dark:divide-gray-700">
              {packages.map((p) => (
                <li
                  key={p.packageName}
                  className="flex items-center gap-3 px-4 py-2.5 text-sm"
                >
                  <span className="min-w-0 flex-1 truncate font-medium text-gray-900 dark:text-gray-100">
                    {p.packageName}
                  </span>

                  {p.trials > 0 && <Badge tone="warn">{p.trials} on trial</Badge>}

                  <span className="shrink-0 tabular-nums text-gray-600 dark:text-gray-300">
                    {p.schools} {p.schools === 1 ? 'school' : 'schools'}
                  </span>

                  <span className="w-28 shrink-0 text-right tabular-nums text-gray-900 dark:text-gray-100">
                    {formatPaise(p.annualPaise)}
                    <span className="text-xs text-gray-500 dark:text-gray-400">/yr</span>
                  </span>
                </li>
              ))}
            </ul>
          )}
        </CardBody>
      </Card>
    </div>
  );
}

/* -------------------------------------------------------------------------- */
/* Tenants                                                                    */
/* -------------------------------------------------------------------------- */

function TenantsCard({ from }) {
  const fetch = useCallback(() => platformApi.tenantsAnalytics({ from }), [from]);
  const state = useAnalytics(fetch, `tenants-${from}`);

  if (state.loading) return <LoadingState label="Loading schools…" />;
  if (state.error) return <ErrorState error={state.error} onRetry={state.reload} />;
  if (!state.data) return null;

  const { busiest, quiet } = state.data;

  return (
    <div className="grid gap-3 lg:grid-cols-2">
      <Card>
        <CardHeader title="Busiest schools" description="By children on the roll" />
        <CardBody className="p-0">
          <SchoolList rows={busiest} empty="No schools yet." />
        </CardBody>
      </Card>

      <Card>
        <CardHeader
          title="Gone quiet"
          description="Children on the roll, no trips in this period"
        />
        <CardBody className="p-0">
          {quiet.length === 0 ? (
            <p className="px-4 py-6 text-center text-sm text-gray-500 dark:text-gray-400">
              Every school with children has run buses in this period.
            </p>
          ) : (
            <>
              {/*
                The one figure on this screen worth acting on today. A tenant
                that has stopped running buses has usually stopped using the
                product, and the renewal is the wrong time to find out.
              */}
              <Alert variant="warning" className="m-3">
                A school with children and no trips has usually stopped using the product. Worth a
                call before the renewal.
              </Alert>
              <SchoolList rows={quiet} empty="" />
            </>
          )}
        </CardBody>
      </Card>
    </div>
  );
}

function SchoolList({ rows, empty }) {
  if (rows.length === 0) {
    return (
      <p className="px-4 py-6 text-center text-sm text-gray-500 dark:text-gray-400">{empty}</p>
    );
  }

  return (
    <ul className="divide-y divide-gray-100 dark:divide-gray-700">
      {rows.map((s) => (
        <li key={String(s.schoolId)} className="flex items-center gap-3 px-4 py-2.5 text-sm">
          <span className="min-w-0 flex-1 truncate font-medium text-gray-900 dark:text-gray-100">
            {s.name}
          </span>

          {s.status !== 'ACTIVE' && <Badge tone="idle">{s.status.toLowerCase()}</Badge>}

          <span className="shrink-0 tabular-nums text-gray-600 dark:text-gray-300">
            {s.students} {s.students === 1 ? 'child' : 'children'}
          </span>
          <span className="w-20 shrink-0 text-right tabular-nums text-gray-500 dark:text-gray-400">
            {s.trips} {s.trips === 1 ? 'trip' : 'trips'}
          </span>
        </li>
      ))}
    </ul>
  );
}

/* -------------------------------------------------------------------------- */
/* Health                                                                     */
/* -------------------------------------------------------------------------- */

function HealthCard({ from }) {
  const { isDark } = useTheme();
  const t = chartTokens(isDark);

  const fetch = useCallback(() => platformApi.healthAnalytics({ from }), [from]);
  const state = useAnalytics(fetch, `health-${from}`);

  if (state.loading) return <LoadingState label="Loading faults…" />;
  if (state.error) return <ErrorState error={state.error} onRetry={state.reload} />;
  if (!state.data) return null;

  const { series, total, serious } = state.data;

  return (
    <ChartCard
      title="Faults over time"
      description={`${total} occurrences · ${serious} serious`}
      hasData={total > 0}
      /*
        Errors are grouped by fingerprint, so one row is a fault and `count`
        is how often it happened. Worth saying, because the number here will
        not match the row count on the Errors tab.
      */
      note="Counted by occurrence, not by grouped row: one bad deploy that threw four hundred times is four hundred here and one row on the Errors tab."
      table={
        <FiguresTable
          caption="Faults per day"
          columns={[
            { key: 'date', label: 'Day' },
            { key: 'errors', label: 'All', numeric: true },
            { key: 'serious', label: 'Serious', numeric: true },
          ]}
          rows={series.map((r) => ({ ...r, key: r.date, date: shortDay(r.date) }))}
        />
      }
    >
      <div role="img" aria-label="Errors per day, with serious ones separated">
        <ResponsiveContainer width="100%" height={200}>
          <BarChart data={series} margin={{ top: 8, right: 8, bottom: 0, left: -16 }}>
            <CartesianGrid vertical={false} stroke={t.grid} />
            <XAxis dataKey="date" tickFormatter={shortDay} minTickGap={16} {...axis(t)} />
            <YAxis allowDecimals={false} {...axis(t)} />
            <Tooltip labelFormatter={shortDay} contentStyle={tooltipStyle(t)} />
            <Bar dataKey="errors" name="All faults" fill={t.neutral} maxBarSize={24} />
            <Bar dataKey="serious" name="Serious" fill={t.attention} maxBarSize={24} radius={[4, 4, 0, 0]} />
          </BarChart>
        </ResponsiveContainer>
      </div>
    </ChartCard>
  );
}

/* -------------------------------------------------------------------------- */

/** The same axis chrome the school reports use, so the two screens match. */
const axis = (t) => ({
  stroke: t.axis,
  tick: { fill: t.text, fontSize: 11 },
  tickLine: false,
  axisLine: { stroke: t.grid },
});

const tooltipStyle = (t) => ({
  background: t.surface,
  border: `1px solid ${t.grid}`,
  borderRadius: 6,
  color: t.text,
  fontSize: 12,
});

export default AnalyticsTab;
