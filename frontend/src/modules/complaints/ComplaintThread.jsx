import { useState } from 'react';
import { useDispatch } from 'react-redux';
import { format } from 'date-fns';
import clsx from 'clsx';
import { Lock, Send } from 'lucide-react';

import { complaints as complaintsApi } from '../../api/resources.js';
import { useMutation } from '../../hooks/useResource.js';
import { usePermission } from '../../hooks/useAuth.js';
import { addToast } from '../../store/uiSlice.js';
import { PERMISSIONS as P } from '../../constants/permissions.js';
import { Alert, Badge, Button, Checkbox, Textarea } from '../../components/ui/index.js';
import { CATEGORY_LABEL, KIND_LABEL, STATUS_LABEL, STATUS_TONE, isOpen } from './complaintLook.js';

/**
 * One thread, read by whoever opened it.
 *
 * The same component for the parent, the teacher and the office, because it
 * is the same conversation and two renderings of it would eventually disagree
 * about what was said. What differs is supplied by the server: a parent's copy
 * simply has no internal notes in it, so there is no "hide this from them"
 * branch here to get wrong.
 *
 * Internal notes are marked rather than separated. Staff reading their own
 * thread need to see the note in the order it was written — a side-panel of
 * notes is how the account of what happened ends up in two halves.
 */
export function ComplaintThread({ complaint, onChanged, compact = false }) {
  const dispatch = useDispatch();
  const { can } = usePermission();

  const isStaff = can(P.COMPLAINT_RESPOND) || can(P.COMPLAINT_MANAGE);

  const [body, setBody] = useState('');
  const [internal, setInternal] = useState(false);

  const reply = useMutation((payload) => complaintsApi.reply(complaint.publicId, payload));

  const send = async () => {
    const text = body.trim();
    if (!text) return;

    const result = await reply.run({ body: text, isInternal: internal });

    if (result.ok) {
      setBody('');
      setInternal(false);
      dispatch(addToast({ message: internal ? 'Note added.' : 'Reply sent.', variant: 'success' }));
      onChanged?.(result.data);
      return;
    }

    dispatch(addToast({ message: result.error.message, variant: 'error' }));
  };

  const messages = complaint.messages ?? [];
  const closed = !isOpen(complaint.status);

  return (
    <div className="space-y-4">
      {/* What was raised. Always first: it is what every reply is about. */}
      <div className="space-y-2">
        <div className="flex flex-wrap items-center gap-2">
          <Badge tone={STATUS_TONE[complaint.status] ?? 'idle'}>
            {STATUS_LABEL[complaint.status] ?? complaint.status}
          </Badge>
          <Badge tone="idle">{KIND_LABEL[complaint.kind] ?? 'Query'}</Badge>
          {complaint.isSafety && <Badge tone="danger">Safety</Badge>}
        </div>

        <p className="text-xs text-gray-500 dark:text-gray-400">
          {CATEGORY_LABEL[complaint.category] ?? complaint.category}
          {complaint.raisedByName ? ` · ${complaint.raisedByName}` : ''}
          {complaint.raisedAt ? ` · ${format(new Date(complaint.raisedAt), 'd MMM yyyy, HH:mm')}` : ''}
        </p>

        <p className="whitespace-pre-line text-sm text-gray-800 dark:text-gray-100">
          {complaint.body}
        </p>
      </div>

      {/* The answer, when there is one. */}
      {complaint.resolutionNote && (
        <Alert variant="success" title="What was decided">
          {complaint.resolutionNote}
        </Alert>
      )}

      {/* The conversation. */}
      {messages.length > 0 && (
        <ul className={clsx('space-y-2', compact && 'max-h-80 overflow-y-auto')}>
          {messages.map((message) => (
            <li
              key={message._id}
              className={clsx(
                'rounded border px-3 py-2',
                message.isInternal
                  ? 'border-dashed border-amber-300 bg-status-warn-bg dark:border-amber-800 dark:bg-status-warn-bg-dk'
                  : 'border-gray-200 bg-gray-50 dark:border-gray-700 dark:bg-gray-800/60',
              )}
            >
              <p className="flex flex-wrap items-center gap-1.5 text-xs text-gray-500 dark:text-gray-400">
                <span className="font-medium text-gray-700 dark:text-gray-200">
                  {message.byName ?? 'Someone'}
                </span>
                {message.at && <span>· {format(new Date(message.at), 'd MMM, HH:mm')}</span>}
                {message.isInternal && (
                  <span className="inline-flex items-center gap-1 font-medium text-status-warn">
                    <Lock className="size-3" aria-hidden="true" />
                    Internal — the parent does not see this
                  </span>
                )}
              </p>
              <p className="mt-1 whitespace-pre-line text-sm text-gray-800 dark:text-gray-100">
                {message.body}
              </p>
            </li>
          ))}
        </ul>
      )}

      {/* Replying. */}
      {closed ? (
        <p className="text-sm text-gray-500 dark:text-gray-400">
          This thread is closed.
          {isStaff ? ' Move it back to “Looking into it” to reply again.' : ''}
        </p>
      ) : (
        <div className="space-y-2">
          <Textarea
            label={isStaff ? 'Reply' : 'Add to this'}
            rows={3}
            value={body}
            onChange={(e) => setBody(e.target.value)}
            placeholder={isStaff ? 'What you can tell them.' : 'Anything else the school should know.'}
          />

          <div className="flex flex-wrap items-center justify-between gap-2">
            {isStaff ? (
              <Checkbox
                label="Internal note"
                hint="Only staff see this."
                checked={internal}
                onChange={(e) => setInternal(e.target.checked)}
              />
            ) : (
              <span />
            )}

            <Button
              size="sm"
              icon={Send}
              onClick={send}
              loading={reply.loading}
              disabled={!body.trim()}
            >
              {internal ? 'Add note' : 'Send'}
            </Button>
          </div>
        </div>
      )}
    </div>
  );
}

export default ComplaintThread;
