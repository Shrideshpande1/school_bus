import { useEffect, useState } from 'react';
import { format } from 'date-fns';

import { students as studentsApi } from '../../api/resources.js';
import { Alert, Badge, Button, Drawer } from '../../components/ui/index.js';

/**
 * Transport history.
 *
 * The visible payoff of effective-dated assignments (ADR-005): every bus this
 * child has travelled on, with the dates, rather than only the current one.
 *
 * Lifted out of `StudentsPage` unchanged so the chart can open it from a
 * student node.
 */
export function TransportHistoryModal({ student, onClose }) {
  const [history, setHistory] = useState(null);
  const [error, setError] = useState(null);

  useEffect(() => {
    studentsApi
      .transportHistory(student._id)
      .then(setHistory)
      .catch((err) => setError(err));
  }, [student._id]);

  return (
    <Drawer
      open
      onClose={onClose}
      title={`Transport history — ${student.firstName}`}
      description="Every assignment, including past ones."
      size="lg"
      footer={<Button onClick={onClose}>Close</Button>}
    >
      {error && <Alert variant="error">Could not load the history.</Alert>}
      {!error && history === null && <p className="text-sm text-gray-500 dark:text-gray-400">Loading…</p>}
      {history?.length === 0 && <p className="text-sm text-gray-500 dark:text-gray-400">No transport has been assigned yet.</p>}

      {history?.length > 0 && (
        <ol className="space-y-3">
          {history.map((a) => (
            <li key={a._id} className="rounded-lg border border-gray-200 dark:border-gray-700 p-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <p className="font-medium text-gray-900 dark:text-gray-100">
                  {a.busId?.fleetNumber ?? 'Bus'} · {a.routeId?.name ?? 'Route'}
                </p>
                <div className="flex gap-1.5">
                  {a.kind === 'TEMPORARY' && <Badge tone="warn">Temporary</Badge>}
                  <Badge tone={a.effectiveTo ? 'idle' : 'ok'}>{a.effectiveTo ? 'Ended' : 'Current'}</Badge>
                </div>
              </div>
              <p className="mt-1 text-xs text-gray-500 dark:text-gray-400">
                {format(new Date(a.effectiveFrom), 'd MMM yyyy')}
                {' → '}
                {a.effectiveTo ? format(new Date(a.effectiveTo), 'd MMM yyyy') : 'ongoing'}
                {a.endedReason ? ` · ${a.endedReason}` : ''}
              </p>
            </li>
          ))}
        </ol>
      )}
    </Drawer>
  );
}

export default TransportHistoryModal;
