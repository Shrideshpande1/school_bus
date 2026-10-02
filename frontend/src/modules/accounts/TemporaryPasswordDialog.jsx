import { useState } from 'react';
import { Check, Copy, KeyRound } from 'lucide-react';

import { Alert, Button, Modal } from '../../components/ui/index.js';

/**
 * Hands over a temporary password, once.
 *
 * The server returns it in the creation response and never again — it is hashed
 * on arrival and `redact()` keeps the field name out of every log. So this
 * dialog is the only moment it exists in a readable form, and it says so
 * plainly rather than letting an administrator close it and go looking.
 *
 * Email delivery is deferred (CLAUDE.md), so the password is passed on out of
 * band: read out, written down, sent by whatever the school already uses. That
 * is exactly why the account cannot do anything until the person it belongs to
 * has replaced it.
 */
export function TemporaryPasswordDialog({ title, name, email, password, onClose }) {
  const [copied, setCopied] = useState(false);

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(password);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      // Clipboard access is refused over plain HTTP and in some webviews; the
      // password is on screen either way, which is what matters.
    }
  };

  return (
    <Modal
      open
      onClose={onClose}
      title={title}
      footer={
        <Button onClick={onClose}>I have passed this on</Button>
      }
    >
      <div className="space-y-4">
        <div className="flex items-start gap-3">
          <span className="mt-0.5 inline-flex size-9 shrink-0 items-center justify-center rounded-full bg-status-ok-bg text-green-800">
            <KeyRound className="size-4" aria-hidden="true" />
          </span>
          <div className="min-w-0">
            <p className="font-medium text-gray-900 dark:text-gray-100">{name}</p>
            <p className="truncate text-sm text-gray-500 dark:text-gray-400">{email}</p>
          </div>
        </div>

        <Alert variant="warning" title="Shown once">
          This password is not stored and cannot be looked up again. If you lose it before handing it
          over, reset the account to issue a new one.
        </Alert>

        <div className="space-y-2">
          <p className="text-xs font-medium uppercase tracking-wide text-gray-500 dark:text-gray-400">
            Temporary password
          </p>
          <div className="flex items-center gap-2">
            <code className="flex-1 select-all rounded-lg bg-gray-100 dark:bg-gray-700 px-3 py-2 font-mono text-base tracking-wider text-gray-900 dark:text-gray-100">
              {password}
            </code>
            <Button
              variant="secondary"
              icon={copied ? Check : Copy}
              onClick={copy}
              aria-label="Copy the temporary password"
            >
              {copied ? 'Copied' : 'Copy'}
            </Button>
          </div>
        </div>

        <p className="text-sm text-gray-500 dark:text-gray-400">
          They will be asked to choose their own password the first time they sign in, and cannot use
          the account until they have.
        </p>
      </div>
    </Modal>
  );
}

export default TemporaryPasswordDialog;
