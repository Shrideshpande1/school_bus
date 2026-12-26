import { useCallback, useState } from 'react';
import { FileText, Plus } from 'lucide-react';

import { filesApi } from '../../api/resources.js';
import { useRecord } from '../../hooks/useResource.js';
import { usePermission } from '../../hooks/useAuth.js';
import { PERMISSIONS as P } from '../../constants/permissions.js';
import {
  Button,
  Drawer,
  EmptyState,
  ErrorState,
  LoadingState,
} from '../../components/ui/index.js';
import { FileList } from './FileList.jsx';
import { UploadDrawer } from './UploadDrawer.jsx';
import { OWNER_LABEL } from './fileLook.js';

/**
 * The documents hanging off one record (`SC-22`, `CO-04`).
 *
 * Opened from the thing they belong to — a bus, a driver, a child — rather
 * than from a documents screen, because a certificate uploaded without a
 * vehicle attached is a certificate nobody will find again. The drawer
 * already knows what it is for, so it never asks.
 *
 * `visibilityOptions` is narrowed by the caller: a child's record can be
 * shared with that child's guardians, a bus's cannot, and offering the option
 * is how a medical form ends up addressed to a bus.
 */
export function OwnerFilesDrawer({
  ownerType,
  ownerId,
  ownerLabel,
  asDocument = true,
  visibilityOptions,
  onClose,
}) {
  const { can } = usePermission();
  const [uploading, setUploading] = useState(false);

  const fetcher = useCallback(
    () => filesApi.list({ ownerType, ownerId }),
    [ownerType, ownerId],
  );

  const { data, loading, error, reload } = useRecord(fetcher, `${ownerType}:${ownerId}`);
  const items = data ?? [];

  return (
    <Drawer
      open
      onClose={onClose}
      title={`${OWNER_LABEL[ownerType] ?? 'Files'} — ${ownerLabel}`}
      description={asDocument ? 'Certificates and papers, with their expiry' : 'Attached files'}
      size="lg"
      headerActions={
        can(P.FILE_UPLOAD) && (
          <Button size="sm" icon={Plus} onClick={() => setUploading(true)}>
            Add
          </Button>
        )
      }
    >
      {loading && !data ? (
        <LoadingState label="Loading documents…" />
      ) : error ? (
        <ErrorState error={error} onRetry={reload} />
      ) : items.length === 0 ? (
        <EmptyState
          icon={FileText}
          title="No documents yet"
          description={
            asDocument
              ? 'Registration, insurance, fitness, permit — each with the date it runs out, so the school is warned before it does.'
              : 'Nothing has been attached yet.'
          }
          action={
            can(P.FILE_UPLOAD) && (
              <Button size="sm" icon={Plus} onClick={() => setUploading(true)}>
                Add a document
              </Button>
            )
          }
        />
      ) : (
        <FileList
          files={items}
          onChanged={reload}
          canRemove={can(P.FILE_MANAGE)}
          showVisibility
        />
      )}

      {uploading && (
        <UploadDrawer
          ownerType={ownerType}
          ownerId={ownerId}
          ownerLabel={ownerLabel}
          asDocument={asDocument}
          visibilityOptions={visibilityOptions}
          onClose={() => setUploading(false)}
          onUploaded={() => {
            setUploading(false);
            reload();
          }}
        />
      )}
    </Drawer>
  );
}

export default OwnerFilesDrawer;
