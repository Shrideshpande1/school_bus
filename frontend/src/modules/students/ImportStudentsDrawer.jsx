import { useCallback, useRef, useState } from 'react';
import { useDispatch } from 'react-redux';
import { AlertTriangle, Check, FileSpreadsheet, SkipForward, Upload } from 'lucide-react';
import clsx from 'clsx';

import { students as studentsApi } from '../../api/resources.js';
import { addToast } from '../../store/uiSlice.js';
import { Alert, Button, Drawer, LoadingState } from '../../components/ui/index.js';

/**
 * Bulk student import (`SC-20`).
 *
 * The one screen in this product that a school uses on its first day and
 * perhaps never again — so it is built for somebody who has not seen it
 * before and will not see it twice.
 *
 * ## Why there are two steps and not one
 *
 * Choosing a file does not import anything. It asks the server what *would*
 * happen and shows the answer: how many children would be created, how many
 * are already on file, and which lines are wrong and why. Only then is there
 * a button that writes.
 *
 * An import that writes on the first click is one where the registrar
 * discovers at row four hundred that the class column was mis-mapped, and
 * cannot tell which of the first three hundred and ninety-nine landed.
 *
 * ## Why the file never leaves the browser as a file
 *
 * It is read here with `FileReader` and sent as text. Nothing is uploaded,
 * nothing is stored, and there is no file sitting on a server afterwards
 * holding four hundred children's names and dates of birth — which is the
 * kind of thing that is easy to create and very hard to remember to delete.
 */
export function ImportStudentsDrawer({ onClose, onImported }) {
  const dispatch = useDispatch();
  const inputRef = useRef(null);

  const [fileName, setFileName] = useState('');
  const [csv, setCsv] = useState('');
  const [plan, setPlan] = useState(null);
  const [result, setResult] = useState(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);

  const choose = useCallback(
    async (file) => {
      if (!file) return;

      setError(null);
      setPlan(null);
      setResult(null);
      setFileName(file.name);
      setBusy(true);

      try {
        const text = await file.text();
        setCsv(text);
        setPlan(await studentsApi.importPreview(text));
      } catch (err) {
        setCsv('');
        setError(err);
      } finally {
        setBusy(false);
      }
    },
    [],
  );

  const commit = useCallback(async () => {
    setBusy(true);
    setError(null);

    try {
      const outcome = await studentsApi.importCommit(csv);
      setResult(outcome);

      dispatch(
        addToast({
          variant: 'success',
          message: `${outcome.counts.created} ${outcome.counts.created === 1 ? 'student' : 'students'} imported.`,
        }),
      );

      onImported?.();
    } catch (err) {
      setError(err);
    } finally {
      setBusy(false);
    }
  }, [csv, dispatch, onImported]);

  const counts = result?.counts ?? plan?.counts;
  const seats = plan?.seats;
  const blockedBySeats = seats != null && !seats.fits;

  return (
    <Drawer
      open
      onClose={onClose}
      title="Import students"
      description="A spreadsheet saved as CSV. Nothing is written until you confirm."
      size="lg"
      footer={
        <div className="flex items-center justify-end gap-2">
          <Button variant="secondary" onClick={onClose}>
            {result ? 'Done' : 'Cancel'}
          </Button>

          {!result && (
            <Button
              icon={Upload}
              disabled={!plan || busy || plan.counts.create === 0 || blockedBySeats}
              loading={busy}
              onClick={commit}
            >
              {plan?.counts.create
                ? `Import ${plan.counts.create} ${plan.counts.create === 1 ? 'student' : 'students'}`
                : 'Import'}
            </Button>
          )}
        </div>
      }
    >
      <div className="space-y-4">
        {!result && (
          <section className="space-y-2">
            <p className="text-sm text-gray-600 dark:text-gray-300">
              The file needs a heading row with at least an{' '}
              <strong className="font-medium">admission number</strong> and a{' '}
              <strong className="font-medium">name</strong>. Add{' '}
              <strong className="font-medium">class</strong> and{' '}
              <strong className="font-medium">section</strong> columns to place each child —
              classes must already exist, because an import never creates one.
            </p>

            {/*
              Said out loud, because it cannot be worked out from the data and
              getting it wrong puts a birthday two months out. `05/03/2015` is
              read as the fifth of March.
            */}
            <p className="text-xs text-gray-500 dark:text-gray-400">
              Dates are read day first: <span className="font-mono">DD/MM/YYYY</span>, or{' '}
              <span className="font-mono">YYYY-MM-DD</span>.
            </p>

            <input
              ref={inputRef}
              type="file"
              accept=".csv,text/csv,text/plain"
              className="sr-only"
              onChange={(event) => choose(event.target.files?.[0])}
            />

            <div className="flex flex-wrap items-center gap-2">
              <Button
                variant="secondary"
                size="sm"
                icon={FileSpreadsheet}
                onClick={() => inputRef.current?.click()}
              >
                {fileName ? 'Choose a different file' : 'Choose a CSV file'}
              </Button>

              {fileName && (
                <span className="truncate text-sm text-gray-600 dark:text-gray-300">{fileName}</span>
              )}
            </div>
          </section>
        )}

        {error && <Alert variant="error">{error.message ?? 'That file could not be read.'}</Alert>}

        {busy && !plan && <LoadingState label="Checking the file…" />}

        {counts && (
          <dl className="grid grid-cols-3 gap-2">
            <Tally
              label={result ? 'Imported' : 'To create'}
              value={result ? counts.created : counts.create}
              icon={Check}
              tone="ok"
            />
            <Tally label="Already on file" value={counts.skip} icon={SkipForward} tone="muted" />
            <Tally
              label="Problem rows"
              value={counts.error + (result?.counts.failed ?? 0)}
              icon={AlertTriangle}
              tone={counts.error || result?.counts.failed ? 'warn' : 'muted'}
            />
          </dl>
        )}

        {/*
          The seat limit, checked against the whole file before anything is
          written. A school three over its package should be told once, not
          discover it on row 398.
        */}
        {blockedBySeats && !result && (
          <Alert variant="error">
            This school&rsquo;s package allows {seats.limit} students, {seats.used} are in use, and
            this file would add {seats.adding}. Remove some rows, or renew onto a larger package.
          </Alert>
        )}

        {plan?.ignoredColumns?.length > 0 && !result && (
          <Alert variant="warning">
            These columns were not recognised and will be ignored:{' '}
            {plan.ignoredColumns.join(', ')}.
          </Alert>
        )}

        {(plan || result) && <Problems rows={result?.rejected ?? plan?.rows} failed={result?.failed} />}

        {plan && !result && plan.counts.create > 0 && (
          <Preview rows={plan.rows.filter((r) => r.verdict === 'CREATE')} />
        )}
      </div>
    </Drawer>
  );
}

/* -------------------------------------------------------------------------- */

function Tally({ label, value, icon: Icon, tone }) {
  const tones = {
    ok: 'text-status-ok',
    warn: 'text-status-warn',
    muted: 'text-gray-500 dark:text-gray-400',
  };

  return (
    <div className="rounded border border-gray-200 p-3 dark:border-gray-700">
      <dt className="flex items-center gap-1.5 text-xs text-gray-500 dark:text-gray-400">
        <Icon className={clsx('size-3.5', tones[tone])} aria-hidden="true" />
        {label}
      </dt>
      <dd className="mt-0.5 text-xl font-semibold tabular-nums text-gray-900 dark:text-gray-100">
        {value ?? 0}
      </dd>
    </div>
  );
}

/**
 * Every bad line, with its spreadsheet row number and what is wrong with it.
 *
 * The row number is the one the registrar sees in their own spreadsheet — the
 * heading is row 1 — because the only thing they are going to do with this
 * list is go and fix those lines.
 */
function Problems({ rows, failed }) {
  const bad = (rows ?? []).filter((r) => r.verdict === 'ERROR');
  const stumbled = failed ?? [];

  if (bad.length === 0 && stumbled.length === 0) return null;

  return (
    <section>
      <h3 className="mb-1.5 text-xs font-semibold uppercase tracking-wide text-gray-500 dark:text-gray-400">
        Rows to fix
      </h3>

      <ul className="divide-y divide-gray-100 rounded border border-gray-200 dark:divide-gray-700 dark:border-gray-700">
        {bad.map((row) => (
          <li key={`e-${row.line}`} className="flex gap-3 px-3 py-2 text-sm">
            <span className="shrink-0 font-mono text-xs text-gray-500 dark:text-gray-400">
              Row {row.line}
            </span>
            <span className="text-gray-700 dark:text-gray-200">{row.errors.join(' ')}</span>
          </li>
        ))}

        {stumbled.map((row) => (
          <li key={`f-${row.line}`} className="flex gap-3 px-3 py-2 text-sm">
            <span className="shrink-0 font-mono text-xs text-gray-500 dark:text-gray-400">
              Row {row.line}
            </span>
            <span className="text-gray-700 dark:text-gray-200">{row.message}</span>
          </li>
        ))}
      </ul>
    </section>
  );
}

/**
 * What will be created, as resolved — the class **name** the server matched,
 * not the name in the file.
 *
 * That difference is the whole reason this list is here: it is where somebody
 * notices that `Grade 5` in their sheet matched a class called `5`.
 */
function Preview({ rows }) {
  return (
    <section>
      <h3 className="mb-1.5 text-xs font-semibold uppercase tracking-wide text-gray-500 dark:text-gray-400">
        Will be created
      </h3>

      <div className="max-h-72 overflow-auto rounded border border-gray-200 dark:border-gray-700">
        <table className="w-full text-sm">
          <thead className="sticky top-0 bg-gray-50 text-left text-xs uppercase tracking-wide text-gray-500 dark:bg-gray-800 dark:text-gray-400">
            <tr>
              <th scope="col" className="px-3 py-1.5 font-medium">
                Row
              </th>
              <th scope="col" className="px-3 py-1.5 font-medium">
                Admission
              </th>
              <th scope="col" className="px-3 py-1.5 font-medium">
                Name
              </th>
              <th scope="col" className="px-3 py-1.5 font-medium">
                Class
              </th>
            </tr>
          </thead>

          <tbody className="divide-y divide-gray-100 dark:divide-gray-700">
            {rows.map((row) => (
              <tr key={row.line}>
                <td className="px-3 py-1.5 font-mono text-xs text-gray-500 dark:text-gray-400">
                  {row.line}
                </td>
                <td className="px-3 py-1.5 tabular-nums text-gray-700 dark:text-gray-200">
                  {row.admissionNumber}
                </td>
                <td className="px-3 py-1.5 text-gray-900 dark:text-gray-100">{row.name}</td>
                <td className="px-3 py-1.5 text-gray-600 dark:text-gray-300">
                  {row.className}
                  {row.sectionName ? ` · ${row.sectionName}` : ''}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </section>
  );
}

export default ImportStudentsDrawer;
