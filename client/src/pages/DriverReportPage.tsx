import { useMemo, useState } from 'react';
import { ArrowLeft, Download, UserRound } from 'lucide-react';
import { Link } from 'react-router-dom';
import { AppShell } from '../components/layout/AppShell';
import { PageHeader } from '../components/layout/PageHeader';
import { Card, CardHeader, EmptyState, ErrorState, LoadingBlock } from '../components/ui/Card';
import { usePolledResource } from '../lib/usePolledResource';

interface DriverTotal {
  ambulanceId: string;
  regNo: string;
  driverName: string;
  driverPhone: string | null;
  cases: number;
  completed: number;
  active: number;
  reassigned: number;
}

interface DriverDay extends DriverTotal {
  date: string;
}

interface DriverReport {
  from: string;
  to: string;
  totalCases: number;
  drivers: DriverTotal[];
  rows: DriverDay[];
}

const DAY_MS = 24 * 3600 * 1000;
const toIso = (value: Date) => new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata' }).format(value);

function prettyDate(iso: string): string {
  const [y, m, d] = iso.split('-').map(Number);
  return new Date(Date.UTC(y!, m! - 1, d!)).toLocaleDateString('en-IN', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
    timeZone: 'UTC',
  });
}

function downloadCsv(rows: DriverDay[], from: string, to: string) {
  const head = ['Date', 'Driver', 'Phone', 'Ambulance', 'Cases', 'Completed', 'Active', 'Reassigned'];
  const lines = rows.map((r) =>
    [r.date, r.driverName, r.driverPhone ?? '', r.regNo, r.cases, r.completed, r.active, r.reassigned]
      .map((value) => `"${String(value).replaceAll('"', '""')}"`)
      .join(','),
  );
  const blob = new Blob([[head.join(','), ...lines].join('\n')], { type: 'text/csv;charset=utf-8' });
  const link = document.createElement('a');
  link.href = URL.createObjectURL(blob);
  link.download = `driver-case-report_${from}_to_${to}.csv`;
  link.click();
  URL.revokeObjectURL(link.href);
}

export function DriverReportPage() {
  const [to, setTo] = useState(() => toIso(new Date()));
  const [from, setFrom] = useState(() => toIso(new Date(Date.now() - 6 * DAY_MS)));
  const datesOk = Boolean(from && to && from <= to);

  const path = useMemo(() => `/reports/driver-cases?from=${from}&to=${to}`, [from, to]);
  const { data, error, loading, refresh } = usePolledResource<DriverReport>(
    datesOk ? path : '/reports/driver-cases',
    60000,
  );

  return (
    <AppShell
      title="Driver report"
      subtitle="Cases handled by each ambulance driver, by date"
      onRefresh={refresh}
    >
      <Link
        to="/dispatcher"
        className="mb-4 inline-flex items-center gap-1.5 text-[12.5px] font-medium text-ink-500 transition hover:text-brand-600"
      >
        <ArrowLeft size={14} /> Back to command center
      </Link>

      <PageHeader
        eyebrow="Reporting"
        title="Driver case report"
        description="A case is counted when a hospital accepted the dispatch and the ambulance was sent. Declined and expired offers are not counted."
        action={
          <button
            type="button"
            className="btn-secondary !px-4 !py-2"
            disabled={!data?.rows.length}
            onClick={() => data && downloadCsv(data.rows, data.from, data.to)}
          >
            <Download size={15} /> Download CSV
          </button>
        }
      />

      <Card className="mb-5">
        <div className="card-pad flex flex-wrap items-end gap-4">
          <div>
            <label className="label" htmlFor="rep-from">From</label>
            <input id="rep-from" type="date" className="input" value={from} max={to}
              onChange={(e) => setFrom(e.target.value)} />
          </div>
          <div>
            <label className="label" htmlFor="rep-to">To</label>
            <input id="rep-to" type="date" className="input" value={to} min={from}
              onChange={(e) => setTo(e.target.value)} />
          </div>
          <div className="flex gap-2">
            {[
              { label: 'Today', days: 0 },
              { label: '7 days', days: 6 },
              { label: '30 days', days: 29 },
            ].map((preset) => (
              <button key={preset.label} type="button" className="btn-ghost"
                onClick={() => {
                  setTo(toIso(new Date()));
                  setFrom(toIso(new Date(Date.now() - preset.days * DAY_MS)));
                }}>
                {preset.label}
              </button>
            ))}
          </div>
          {!datesOk ? (
            <p className="field-error">The start date must not be after the end date.</p>
          ) : null}
        </div>
      </Card>

      {loading && !data ? (
        <Card><LoadingBlock label="Building the driver report" /></Card>
      ) : error && !data ? (
        <Card><ErrorState message={error} onRetry={refresh} /></Card>
      ) : data ? (
        <div className="space-y-5">
          <Card>
            <CardHeader
              icon={UserRound}
              title="Cases per driver"
              subtitle={`${prettyDate(data.from)} to ${prettyDate(data.to)} · ${data.totalCases} case${data.totalCases === 1 ? '' : 's'} in total`}
            />
            {data.drivers.length ? (
              <div className="grid gap-3 p-5 sm:grid-cols-2 sm:p-6 xl:grid-cols-4">
                {data.drivers.map((driver) => (
                  <div key={driver.ambulanceId} className="rounded-xl border border-ink-200/70 bg-ink-50/50 p-4">
                    <p className="truncate text-[13.5px] font-semibold text-ink-900">{driver.driverName}</p>
                    <p className="text-[12px] text-ink-500">
                      {driver.regNo}{driver.driverPhone ? ` · ${driver.driverPhone}` : ''}
                    </p>
                    <p className="mt-2 text-[28px] font-bold leading-none tabular-nums text-ink-900">
                      {driver.cases}
                      <span className="ml-1 text-[12px] font-semibold text-ink-500">cases</span>
                    </p>
                    <p className="mt-1.5 text-[12px] text-ink-500">
                      {driver.completed} completed · {driver.active} active
                      {driver.reassigned ? ` · ${driver.reassigned} reassigned` : ''}
                    </p>
                  </div>
                ))}
              </div>
            ) : (
              <EmptyState title="No cases in this range" description="Try a wider date range." />
            )}
          </Card>

          <Card>
            <CardHeader title="Day-by-day" subtitle="One row per driver per date" />
            <div className="overflow-x-auto">
              <table className="w-full min-w-[640px] text-[13px]">
                <thead className="table-head">
                  <tr>
                    <th className="px-5 py-2.5">Date</th>
                    <th className="px-3 py-2.5">Driver</th>
                    <th className="px-3 py-2.5">Ambulance</th>
                    <th className="px-3 py-2.5 text-right">Cases</th>
                    <th className="px-3 py-2.5 text-right">Completed</th>
                    <th className="px-3 py-2.5 text-right">Active</th>
                    <th className="px-5 py-2.5 text-right">Reassigned</th>
                  </tr>
                </thead>
                <tbody>
                  {data.rows.map((row) => (
                    <tr key={`${row.date}-${row.ambulanceId}`} className="border-t border-ink-200/60">
                      <td className="px-5 py-2.5 tabular-nums text-ink-700">{prettyDate(row.date)}</td>
                      <td className="px-3 py-2.5 font-medium text-ink-900">{row.driverName}</td>
                      <td className="px-3 py-2.5 text-ink-500">{row.regNo}</td>
                      <td className="px-3 py-2.5 text-right font-semibold tabular-nums">{row.cases}</td>
                      <td className="px-3 py-2.5 text-right tabular-nums">{row.completed}</td>
                      <td className="px-3 py-2.5 text-right tabular-nums">{row.active}</td>
                      <td className="px-5 py-2.5 text-right tabular-nums">{row.reassigned}</td>
                    </tr>
                  ))}
                  {!data.rows.length ? (
                    <tr>
                      <td colSpan={7} className="px-5 py-8 text-center text-ink-500">
                        No cases were handled in this date range.
                      </td>
                    </tr>
                  ) : null}
                </tbody>
              </table>
            </div>
          </Card>
        </div>
      ) : null}
    </AppShell>
  );
}
