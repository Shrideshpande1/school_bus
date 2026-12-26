import { useEffect, useState } from 'react';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { z } from 'zod';
import { useDispatch } from 'react-redux';
import { format } from 'date-fns';
import clsx from 'clsx';

import { api, unwrap } from '../../api/client.js';
import { complaints as complaintsApi, family as familyApi } from '../../api/resources.js';
import { useMutation } from '../../hooks/useResource.js';
import { addToast } from '../../store/uiSlice.js';
import { Alert, Button, Drawer, Input, Select, Textarea } from '../../components/ui/index.js';
import { CATEGORIES, KINDS, RECIPIENTS, isSafetyCategory } from './complaintLook.js';

/**
 * A parent raises a query or a complaint (`PA-09`).
 *
 * Two things here are not form plumbing.
 *
 * **Who it is for.** The parent names a type — the class teacher, the office,
 * the driver — and the server resolves that to an account where it honestly
 * can. Asking a parent to pick the right person out of a staff list would get
 * it wrong half the time, and naming the office is always a valid answer.
 *
 * **The evidence.** A complaint about a drop-off that did not happen is
 * really a complaint about the notification that said it did, so that
 * notification can be attached. Retyping "it said 15:42" loses the one part
 * of the account that is not somebody's memory.
 */
const schema = z.object({
  kind: z.enum(['QUERY', 'COMPLAINT']),
  category: z.enum([
    'CHILD_SAFETY',
    'DRIVING',
    'DELAY',
    'MISSED_STOP',
    'STAFF_CONDUCT',
    'VEHICLE_CONDITION',
    'BILLING',
    'OTHER',
  ]),
  recipientType: z.enum(['OFFICE', 'TEACHER', 'CARETAKER', 'DRIVER']),
  studentId: z.string().optional(),
  subject: z.string().trim().min(1, 'Required').max(160),
  body: z.string().trim().min(1, 'Please say what happened').max(4000),
});

export function RaiseQueryDrawer({ onClose, onRaised }) {
  const dispatch = useDispatch();

  const [children, setChildren] = useState([]);
  const [recent, setRecent] = useState([]);
  const [evidence, setEvidence] = useState('');

  useEffect(() => {
    let live = true;

    Promise.all([
      familyApi.children().catch(() => []),
      api
        .get('/notifications', { params: { limit: 25 } })
        .then(unwrap)
        .catch(() => ({ items: [] })),
    ]).then(([kids, notifications]) => {
      if (!live) return;
      setChildren(kids ?? []);
      setRecent(notifications.items ?? []);
    });

    return () => {
      live = false;
    };
  }, []);

  const {
    register,
    handleSubmit,
    watch,
    setError,
    formState: { errors },
  } = useForm({
    resolver: zodResolver(schema),
    defaultValues: {
      kind: 'QUERY',
      category: 'OTHER',
      recipientType: 'OFFICE',
      studentId: '',
      subject: '',
      body: '',
    },
  });

  const category = watch('category');
  const recipientType = watch('recipientType');

  const save = useMutation((payload) => complaintsApi.raise(payload));

  const onSubmit = async (values) => {
    const result = await save.run({
      ...values,
      studentId: values.studentId || undefined,
      notificationPublicId: evidence || undefined,
    });

    if (result.ok) {
      dispatch(addToast({ message: 'Sent to the school.', variant: 'success' }));
      onRaised?.(result.data);
      return;
    }

    for (const [field, message] of Object.entries(result.error.fieldErrors ?? {})) {
      setError(field, { message });
    }
    if (!result.error.fieldErrors) {
      dispatch(addToast({ message: result.error.message, variant: 'error' }));
    }
  };

  const childOptions = children.map((child) => ({
    value: String(child._id),
    label: `${child.firstName} ${child.lastName ?? ''}`.trim(),
  }));

  /*
   * Naming the class teacher only works when the server knows which class, and
   * it reads that from the child. Saying so beats silently sending it to the
   * office instead.
   */
  const needsChild = recipientType === 'TEACHER';
  const childMissing = needsChild && !watch('studentId') && childOptions.length > 0;

  return (
    <Drawer
      open
      onClose={onClose}
      title="Raise something with the school"
      description="A question or a complaint. You will be told when it is answered."
      size="lg"
      footer={
        <>
          <Button variant="cancel" onClick={onClose} disabled={save.loading}>
            Cancel
          </Button>
          <Button onClick={handleSubmit(onSubmit)} loading={save.loading}>
            Send
          </Button>
        </>
      }
    >
      <form onSubmit={handleSubmit(onSubmit)} className="space-y-4" noValidate>
        {save.error && !save.error.fieldErrors && (
          <Alert variant="error" correlationId={save.error.correlationId}>
            {save.error.message}
          </Alert>
        )}

        <div className="grid gap-4 sm:grid-cols-2">
          <Select
            label="Is this a question or a complaint?"
            required
            options={KINDS}
            error={errors.kind?.message}
            {...register('kind')}
          />
          <Select
            label="What is it about?"
            required
            options={CATEGORIES}
            error={errors.category?.message}
            {...register('category')}
          />
        </div>

        {isSafetyCategory(category) && (
          <Alert variant="warning" title="This goes to the school as a safety matter">
            It is kept on the record and cannot be quietly filed away. If your child is in
            immediate danger, telephone the school rather than using this form.
          </Alert>
        )}

        <div className="grid gap-4 sm:grid-cols-2">
          <Select
            label="Who is it for?"
            required
            options={RECIPIENTS}
            hint="The office sees everything either way."
            error={errors.recipientType?.message}
            {...register('recipientType')}
          />

          {childOptions.length > 0 && (
            <Select
              label="Which child?"
              placeholder={childOptions.length === 1 ? undefined : 'Not about one child'}
              options={childOptions}
              error={errors.studentId?.message}
              {...register('studentId')}
            />
          )}
        </div>

        {childMissing && (
          <p className="text-xs text-status-warn">
            Choose a child so the school knows which class teacher to send it to. Without one it
            goes to the office.
          </p>
        )}

        <Input
          label="Subject"
          placeholder="The bus did not come this morning"
          required
          error={errors.subject?.message}
          {...register('subject')}
        />

        <Textarea
          label="What happened"
          rows={5}
          required
          placeholder="Where, when, and what you saw."
          error={errors.body?.message}
          {...register('body')}
        />

        {recent.length > 0 && (
          <fieldset>
            <legend className="mb-1.5 text-xs font-medium text-gray-600 dark:text-gray-400">
              Is this about a message you were sent?
            </legend>

            <div className="max-h-44 space-y-1 overflow-y-auto rounded-sm border border-gray-300 p-2 dark:border-gray-600">
              {recent.map((notification) => {
                const chosen = evidence === notification.publicId;

                return (
                  <button
                    key={notification.publicId}
                    type="button"
                    // Choosing the same one again clears it: the only other way
                    // out of a radio group is a "none" option nobody reads.
                    onClick={() => setEvidence(chosen ? '' : notification.publicId)}
                    aria-pressed={chosen}
                    className={clsx(
                      'block w-full rounded px-2 py-1.5 text-left text-sm transition-colors',
                      chosen
                        ? 'bg-brand-50 text-brand-900 dark:bg-brand-900/40 dark:text-brand-100'
                        : 'hover:bg-gray-100 dark:hover:bg-gray-700',
                    )}
                  >
                    <span className="block truncate font-medium">{notification.title}</span>
                    <span className="block truncate text-xs text-gray-500 dark:text-gray-400">
                      {notification.createdAt
                        ? format(new Date(notification.createdAt), 'd MMM, HH:mm')
                        : ''}
                      {notification.body ? ` · ${notification.body}` : ''}
                    </span>
                  </button>
                );
              })}
            </div>

            <p className="mt-1 px-1 text-xs text-gray-500 dark:text-gray-400">
              {evidence
                ? 'Attached. The school sees exactly what you were told.'
                : 'Optional. Attaching it saves you retyping what it said.'}
            </p>
          </fieldset>
        )}
      </form>
    </Drawer>
  );
}

export default RaiseQueryDrawer;
