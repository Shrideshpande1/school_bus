import { useState } from 'react';
import { useDispatch } from 'react-redux';
import { format } from 'date-fns';
import { Download, Trash2 } from 'lucide-react';

import { filesApi } from '../../api/resources.js';
import { useMutation } from '../../hooks/useResource.js';
import { addToast } from '../../store/uiSlice.js';
import { ActionIcon, Badge, Card, CardBody, ConfirmDialog } from '../../components/ui/index.js';
import { fileIcon, expiryState, readableSize, VISIBILITY_LABEL } from './fileLook.js';

/**
 * A list of files, with the one action that matters.
 *
 * Downloading fetches the bytes through the API and hands the browser a blob,
 * rather than linking to storage. That is the whole of `PL-27`'s rule in one
 * function: there is no URL anywhere that serves a child's document to
 * whoever happens to have it.
 *
 * The object URL is revoked as soon as the browser has taken it. Leaving them
 * attached to the document keeps every file ever viewed in memory for the
 * life of the tab.
 */
export function FileList({ files = [], onChanged, canRemove = false, showVisibility = false }) {
  const dispatch = useDispatch();
  const [removing, setRemoving] = useState(null);
  const [busy, setBusy] = useState(null);

  const remove = useMutation((id) => filesApi.remove(id));

  const download = async (file) => {
    setBusy(file.publicId);
    try {
      const url = await filesApi.download(file.publicId);

      const link = document.createElement('a');
      link.href = url;
      link.download = file.originalName;
      document.body.appendChild(link);
      link.click();
      link.remove();

      // A tick, so the browser has started the download before the URL dies.
      setTimeout(() => URL.revokeObjectURL(url), 10_000);
    } catch {
      dispatch(addToast({ message: 'That file could not be downloaded.', variant: 'error' }));
    } finally {
      setBusy(null);
    }
  };

  const confirmRemove = async () => {
    const result = await remove.run(removing.publicId);
    dispatch(
      addToast(
        result.ok
          ? { message: `${removing.originalName} removed.`, variant: 'success' }
          : { message: result.error.message, variant: 'error' },
      ),
    );
    if (result.ok) {
      setRemoving(null);
      onChanged?.();
    }
  };

  if (files.length === 0) return null;

  return (
    <>
      <ul className="space-y-2">
        {files.map((file) => {
          const Icon = fileIcon(file.mimeType);
          const expiry = expiryState(file.expiresOn);

          return (
            <li key={file.publicId}>
              <Card>
                <CardBody className="flex items-start gap-3 py-3">
                  <Icon
                    className="mt-0.5 size-5 shrink-0 text-brand-600 dark:text-brand-300"
                    aria-hidden="true"
                  />

                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <p className="truncate text-sm font-medium text-gray-900 dark:text-gray-100">
                        {file.label || file.originalName}
                      </p>
                      {expiry && <Badge tone={expiry.tone}>{expiry.label}</Badge>}
                      {showVisibility && (
                        <Badge tone="idle">
                          {VISIBILITY_LABEL[file.visibility] ?? file.visibility}
                        </Badge>
                      )}
                    </div>

                    <p className="mt-0.5 truncate text-xs text-gray-500 dark:text-gray-400">
                      {file.originalName} · {readableSize(file.size)}
                      {file.forChild ? ` · ${file.forChild}` : ''}
                      {file.expiresOn
                        ? ` · expires ${format(new Date(file.expiresOn), 'd MMM yyyy')}`
                        : ''}
                      {file.uploadedByName ? ` · ${file.uploadedByName}` : ''}
                    </p>

                    {file.note && (
                      <p className="mt-1 text-sm text-gray-700 dark:text-gray-200">{file.note}</p>
                    )}
                  </div>

                  <div className="flex shrink-0 items-center gap-0.5">
                    <ActionIcon
                      intent="view"
                      icon={Download}
                      label={`Download ${file.originalName}`}
                      loading={busy === file.publicId}
                      onClick={() => download(file)}
                    />
                    {canRemove && (
                      <ActionIcon
                        intent="delete"
                        icon={Trash2}
                        label={`Remove ${file.originalName}`}
                        onClick={() => setRemoving(file)}
                      />
                    )}
                  </div>
                </CardBody>
              </Card>
            </li>
          );
        })}
      </ul>

      <ConfirmDialog
        open={Boolean(removing)}
        onClose={() => setRemoving(null)}
        onConfirm={confirmRemove}
        loading={remove.loading}
        title="Remove this file?"
        message={
          removing
            ? `“${removing.originalName}” will no longer be downloadable. The record of who uploaded it, and who removed it, is kept.`
            : ''
        }
        confirmLabel="Remove it"
        cancelLabel="Keep it"
      />
    </>
  );
}

export default FileList;
