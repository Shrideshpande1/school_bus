import { useRef, useState } from 'react';
import { useDispatch } from 'react-redux';
import { Paperclip, Upload } from 'lucide-react';
import clsx from 'clsx';

import { filesApi } from '../../api/resources.js';
import { useMutation } from '../../hooks/useResource.js';
import { addToast } from '../../store/uiSlice.js';
import { Alert, Button, Drawer, Input, Select, Textarea } from '../../components/ui/index.js';
import {
  ACCEPTED,
  DOCUMENT_KINDS,
  VISIBILITIES,
  fileIcon,
  readableSize,
} from './fileLook.js';

/**
 * Attach a file to something (`PL-27`, `SC-22`, `SC-28`).
 *
 * `ownerType` and `ownerId` come from wherever this was opened — the bus
 * drawer, a child's record, the school's own documents — so the drawer never
 * asks "what is this for". It already knows.
 *
 * Who may see it is asked every time and defaults to staff. A file shared by
 * accident cannot be unshared from the people who have already read it, so the
 * safe answer is the one that needs no thought and the sharing one is the
 * deliberate act.
 */
export function UploadDrawer({
  ownerType,
  ownerId,
  ownerLabel,
  /** Documents have an expiry; a circular does not. */
  asDocument = false,
  visibilityOptions = VISIBILITIES,
  defaultVisibility = 'STAFF',
  onClose,
  onUploaded,
}) {
  const dispatch = useDispatch();
  const inputRef = useRef(null);

  const [file, setFile] = useState(null);
  const [progress, setProgress] = useState(0);
  const [form, setForm] = useState({
    label: '',
    note: '',
    visibility: defaultVisibility,
    documentKind: asDocument ? 'INSURANCE' : '',
    issuedOn: '',
    expiresOn: '',
  });

  const set = (key) => (e) => setForm((f) => ({ ...f, [key]: e.target.value }));

  const save = useMutation(() =>
    filesApi.upload(
      file,
      {
        ownerType,
        ownerId,
        visibility: form.visibility,
        label: form.label,
        note: form.note,
        documentKind: asDocument ? form.documentKind : undefined,
        issuedOn: asDocument ? form.issuedOn : undefined,
        expiresOn: asDocument ? form.expiresOn : undefined,
      },
      { onProgress: setProgress },
    ),
  );

  const submit = async () => {
    if (!file) return;

    const result = await save.run();
    setProgress(0);

    if (result.ok) {
      dispatch(addToast({ message: `${file.name} uploaded.`, variant: 'success' }));
      onUploaded?.(result.data);
      return;
    }

    dispatch(addToast({ message: result.error.message, variant: 'error' }));
  };

  const Icon = file ? fileIcon(file.type) : Paperclip;

  return (
    <Drawer
      open
      onClose={onClose}
      title={asDocument ? 'Add a document' : 'Upload a file'}
      description={ownerLabel}
      size="lg"
      footer={
        <>
          <Button variant="cancel" onClick={onClose} disabled={save.loading}>
            Cancel
          </Button>
          <Button onClick={submit} loading={save.loading} disabled={!file}>
            {file ? 'Upload' : 'Choose a file first'}
          </Button>
        </>
      }
    >
      <div className="space-y-4">
        {save.error && (
          <Alert variant="error" correlationId={save.error.correlationId}>
            {save.error.message}
          </Alert>
        )}

        {/*
          A button rather than a styled file input. The native control cannot
          be made to show the chosen file's size and type, which is the one
          thing worth seeing before a 15MB upload is attempted.
        */}
        <div>
          <input
            ref={inputRef}
            type="file"
            accept={ACCEPTED}
            className="sr-only"
            onChange={(e) => setFile(e.target.files?.[0] ?? null)}
          />

          <button
            type="button"
            onClick={() => inputRef.current?.click()}
            className={clsx(
              'flex w-full items-center gap-3 rounded border border-dashed px-4 py-5 text-left transition-colors',
              file
                ? 'border-brand-400 bg-brand-50/50 dark:border-brand-500 dark:bg-brand-900/20'
                : 'border-gray-300 hover:bg-gray-50 dark:border-gray-600 dark:hover:bg-gray-700/40',
            )}
          >
            <Icon className="size-6 shrink-0 text-brand-600 dark:text-brand-300" aria-hidden="true" />
            <span className="min-w-0 flex-1">
              <span className="block truncate text-sm font-medium text-gray-900 dark:text-gray-100">
                {file ? file.name : 'Choose a file'}
              </span>
              <span className="block text-xs text-gray-500 dark:text-gray-400">
                {file
                  ? readableSize(file.size)
                  : 'PDF, images, Word or Excel. Up to 15MB.'}
              </span>
            </span>
            <Upload className="size-4 shrink-0 text-gray-400" aria-hidden="true" />
          </button>

          {save.loading && progress > 0 && (
            <div
              className="mt-2 h-1 overflow-hidden rounded bg-gray-200 dark:bg-gray-700"
              role="progressbar"
              aria-valuenow={progress}
              aria-valuemin={0}
              aria-valuemax={100}
              aria-label="Upload progress"
            >
              <div
                className="h-full bg-brand-500 transition-all"
                style={{ width: `${progress}%` }}
              />
            </div>
          )}
        </div>

        <Input
          label="What is it"
          placeholder={asDocument ? 'Insurance 2026–27' : 'Term 2 fee circular'}
          value={form.label}
          onChange={set('label')}
        />

        {asDocument && (
          <div className="grid gap-4 sm:grid-cols-3">
            <Select
              label="Kind"
              options={DOCUMENT_KINDS}
              value={form.documentKind}
              onChange={set('documentKind')}
            />
            <Input label="Issued" type="date" value={form.issuedOn} onChange={set('issuedOn')} />
            <Input
              label="Expires"
              type="date"
              hint="The school is warned a month, a week and the day it lapses."
              value={form.expiresOn}
              onChange={set('expiresOn')}
            />
          </div>
        )}

        <Select
          label="Who can see it"
          required
          options={visibilityOptions}
          hint="Staff only unless you choose otherwise. A file cannot be unshared from someone who has read it."
          value={form.visibility}
          onChange={set('visibility')}
        />

        <Textarea label="Note" rows={2} value={form.note} onChange={set('note')} />
      </div>
    </Drawer>
  );
}

export default UploadDrawer;
