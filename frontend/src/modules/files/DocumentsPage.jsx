import { useCallback, useState } from 'react';
import { FileText, Plus, ShieldAlert } from 'lucide-react';

import { filesApi } from '../../api/resources.js';
import { useRecord } from '../../hooks/useResource.js';
import { usePermission } from '../../hooks/useAuth.js';
import { PERMISSIONS as P } from '../../constants/permissions.js';
import {
  Alert,
  Button,
  Card,
  EmptyState,
  ErrorState,
  LoadingState,
  StatCard,
  Tabs,
} from '../../components/ui/index.js';
import { FileList } from './FileList.jsx';
import { UploadDrawer } from './UploadDrawer.jsx';
import { expiryState } from './fileLook.js';

/**
 * The school's documents and shared files (`SC-22`, `SC-28`, `CO-04`).
 *
 * Two tabs because there are two jobs. **Renewals** is a worklist: what is
 * lapsing, soonest first, including what already has — that ordering is the
 * screen's whole argument, since a certificate that expired last week is more
 * urgent than one expiring next month and any other sort buries it.
 * **Shared** is the other direction: what the office has sent out.
 *
 * Vehicle and crew documents are uploaded from the record they belong to —
 * the bus, the driver — rather than here, because a document with no vehicle
 * attached is a document nobody will find again.
 */
const PANEL_ID = 'documents-panel';

export function DocumentsPage() {
  const { can } = usePermission();
  const [tab, setTab] = useState('renewals');
  const [uploading, setUploading] = useState(false);

  const tabs = [
    { value: 'renewals', label: 'Renewals' },
    { value: 'shared', label: 'Shared with families' },
  ];

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <Tabs tabs={tabs} value={tab} onChange={setTab} label="Documents" panelId={PANEL_ID} />

        {can(P.FILE_UPLOAD) && tab === 'shared' && (
          <Button size="sm" icon={Plus} onClick={() => setUploading(true)}>
            Share a file
          </Button>
        )}
      </div>

      <div id={PANEL_ID} role="tabpanel" aria-labelledby={`tab-${tab}`} tabIndex={-1}>
        {tab === 'renewals' ? <Renewals /> : <Shared onUpload={() => setUploading(true)} />}
      </div>

      {uploading && (
        <UploadDrawer
          ownerType="SCHOOL"
          ownerLabel="Shared with families"
          defaultVisibility="ALL_PARENTS"
          onClose={() => setUploading(false)}
          onUploaded={() => {
            setUploading(false);
            // Remount the tab so its own fetch runs again.
            setTab((t) => t);
            window.dispatchEvent(new Event('files:changed'));
          }}
        />
      )}
    </div>
  );
}

/* -------------------------------------------------------------------------- */

function Renewals() {
  const fetcher = useCallback(() => filesApi.expiring(60), []);
  const { data, loading, error, reload } = useRecord(fetcher, 'expiring');

  if (loading && !data) return <LoadingState label="Loading documents…" />;
  if (error) return <ErrorState error={error} onRetry={reload} />;

  const items = data ?? [];
  const lapsed = items.filter((f) => expiryState(f.expiresOn)?.days < 0);
  const soon = items.filter((f) => {
    const days = expiryState(f.expiresOn)?.days;
    return days >= 0 && days <= 30;
  });

  return (
    <div className="space-y-4">
      <div className="grid gap-3 sm:grid-cols-3">
        <StatCard label="Expired" value={lapsed.length} tone="danger" icon={ShieldAlert} />
        <StatCard label="Due within a month" value={soon.length} tone="warn" />
        <StatCard label="Tracked" value={items.length} />
      </div>

      {lapsed.length > 0 && (
        <Alert variant="error" title={`${lapsed.length} document(s) have expired`}>
          A vehicle whose fitness certificate or insurance has lapsed should not be carrying
          children. The school is also told by notification a month, a week and the day each one
          lapses.
        </Alert>
      )}

      {items.length === 0 ? (
        <Card>
          <EmptyState
            icon={FileText}
            title="Nothing due"
            description="Documents with an expiry date appear here as they approach it. Add them from the bus or the staff member they belong to."
          />
        </Card>
      ) : (
        <FileList files={items} onChanged={reload} canRemove showVisibility={false} />
      )}
    </div>
  );
}

/* -------------------------------------------------------------------------- */

function Shared({ onUpload }) {
  const fetcher = useCallback(() => filesApi.list({ ownerType: 'SCHOOL' }), []);
  const { data, loading, error, reload } = useRecord(fetcher, 'school-files');

  if (loading && !data) return <LoadingState label="Loading files…" />;
  if (error) return <ErrorState error={error} onRetry={reload} />;

  const items = data ?? [];

  if (items.length === 0) {
    return (
      <Card>
        <EmptyState
          icon={FileText}
          title="Nothing shared yet"
          description="Circulars, fee notices and forms sent to families appear here."
          action={
            <Button size="sm" icon={Plus} onClick={onUpload}>
              Share a file
            </Button>
          }
        />
      </Card>
    );
  }

  return <FileList files={items} onChanged={reload} canRemove showVisibility />;
}

export default DocumentsPage;
