import { useEffect, useState } from 'react';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { z } from 'zod';
import { useDispatch } from 'react-redux';

import { calendar as calendarApi, classes as classesApi } from '../../api/resources.js';
import { useMutation } from '../../hooks/useResource.js';
import { addToast } from '../../store/uiSlice.js';
import {
  Alert,
  Button,
  Checkbox,
  Drawer,
  Input,
  Select,
  Textarea,
} from '../../components/ui/index.js';
import { EVENT_KINDS } from './calendarLook.js';

/**
 * Add or correct an event.
 *
 * Audience is a list of classes, and naming none means the whole school.
 * That is the server's rule as well as this form's, so the empty state is the
 * common case rather than an unfilled field — an annual day concerns
 * everybody and should not have to be addressed to twenty classes one at a
 * time (`SC-26`).
 *
 * `affectsTransport` exists because the question a parent asks about a school
 * event is almost always a transport question: does the bus still come, and
 * when. The note beside it is where the answer goes.
 */
const time = z
  .string()
  .regex(/^([01]\d|2[0-3]):[0-5]\d$/, 'Use HH:mm, 24-hour.')
  .or(z.literal(''));

const schema = z
  .object({
    title: z.string().trim().min(1, 'Required').max(160),
    kind: z.enum(['FUNCTION', 'SPORTS', 'PARENT_MEETING', 'EXAM', 'TRIP', 'OTHER']),
    startsOn: z.string().min(1, 'Required'),
    endsOn: z.string().optional(),
    startTime: time.optional(),
    endTime: time.optional(),
    venue: z.string().trim().max(160).optional(),
    description: z.string().trim().max(2000).optional(),
    affectsTransport: z.boolean(),
    transportNote: z.string().trim().max(300).optional(),
  })
  .refine((d) => !d.endsOn || d.endsOn >= d.startsOn, {
    message: 'An event cannot end before it starts.',
    path: ['endsOn'],
  })
  .refine((d) => !d.endTime || !d.startTime || d.endTime > d.startTime, {
    message: 'The finish has to be after the start.',
    path: ['endTime'],
  });

/** `2026-03-14T00:00:00.000Z` back to the `2026-03-14` a date input wants. */
const dateValue = (value) => (value ? String(value).slice(0, 10) : '');

export function EventDrawer({ event, onClose, onSaved }) {
  const dispatch = useDispatch();
  const isEdit = Boolean(event?.publicId);

  const [classOptions, setClassOptions] = useState([]);
  const [audience, setAudience] = useState(() =>
    (event?.classIds ?? []).map((c) => String(c._id ?? c)),
  );

  useEffect(() => {
    let live = true;
    classesApi
      .list({ limit: 100, sort: 'level' })
      .then((res) => live && setClassOptions(res.data ?? []))
      .catch(() => live && setClassOptions([]));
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
      title: event?.title ?? '',
      kind: event?.kind ?? 'FUNCTION',
      startsOn: dateValue(event?.startsOn),
      endsOn: dateValue(event?.endsOn),
      startTime: event?.startTime ?? '',
      endTime: event?.endTime ?? '',
      venue: event?.venue ?? '',
      description: event?.description ?? '',
      affectsTransport: event?.affectsTransport ?? false,
      transportNote: event?.transportNote ?? '',
    },
  });

  const affectsTransport = watch('affectsTransport');

  const save = useMutation((body) =>
    isEdit ? calendarApi.updateEvent(event.publicId, body) : calendarApi.createEvent(body),
  );

  const onSubmit = async (values) => {
    const result = await save.run({
      ...values,
      endsOn: values.endsOn || null,
      // The server's schema rejects an empty string where it wants `HH:mm`,
      // so an untouched optional field is omitted rather than sent blank.
      startTime: values.startTime || undefined,
      endTime: values.endTime || undefined,
      venue: values.venue || undefined,
      description: values.description || undefined,
      transportNote: values.affectsTransport ? values.transportNote || undefined : undefined,
      classIds: audience,
    });

    if (result.ok) {
      dispatch(addToast({ message: `${values.title} saved.`, variant: 'success' }));
      onSaved();
      return;
    }

    for (const [field, message] of Object.entries(result.error.fieldErrors ?? {})) {
      setError(field, { message });
    }
  };

  const toggle = (id) =>
    setAudience((current) =>
      current.includes(id) ? current.filter((c) => c !== id) : [...current, id],
    );

  return (
    <Drawer
      open
      onClose={onClose}
      title={isEdit ? `Edit ${event.title}` : 'Add an event'}
      description="Dated, so a parent can look it up rather than search an inbox for it."
      size="lg"
      footer={
        <>
          <Button variant="cancel" onClick={onClose} disabled={save.loading}>
            Cancel
          </Button>
          <Button onClick={handleSubmit(onSubmit)} loading={save.loading}>
            {isEdit ? 'Save' : 'Add'}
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

        <div className="grid gap-4 sm:grid-cols-[1fr_12rem]">
          <Input
            label="Title"
            placeholder="Annual day"
            required
            error={errors.title?.message}
            {...register('title')}
          />
          <Select
            label="Kind"
            required
            options={EVENT_KINDS}
            error={errors.kind?.message}
            {...register('kind')}
          />
        </div>

        <div className="grid gap-4 sm:grid-cols-2">
          <Input
            label="Date"
            type="date"
            required
            error={errors.startsOn?.message}
            {...register('startsOn')}
          />
          <Input
            label="Last day"
            type="date"
            hint="Only if it runs over more than one day."
            error={errors.endsOn?.message}
            {...register('endsOn')}
          />
        </div>

        <div className="grid gap-4 sm:grid-cols-3">
          <Input
            label="Starts"
            type="time"
            error={errors.startTime?.message}
            {...register('startTime')}
          />
          <Input
            label="Finishes"
            type="time"
            error={errors.endTime?.message}
            {...register('endTime')}
          />
          <Input
            label="Venue"
            placeholder="School ground"
            error={errors.venue?.message}
            {...register('venue')}
          />
        </div>

        <Textarea
          label="Description"
          rows={3}
          placeholder="What is happening, and anything parents need to bring or do."
          error={errors.description?.message}
          {...register('description')}
        />

        <fieldset>
          <legend className="mb-1.5 text-xs font-medium text-gray-600 dark:text-gray-400">
            Who it concerns
          </legend>

          {classOptions.length === 0 ? (
            <p className="text-sm text-gray-500 dark:text-gray-400">No classes to choose from.</p>
          ) : (
            <div className="max-h-44 space-y-1.5 overflow-y-auto rounded-sm border border-gray-300 p-2.5 dark:border-gray-600">
              {classOptions.map((klass) => (
                <Checkbox
                  key={klass._id}
                  label={`Class ${klass.name}`}
                  checked={audience.includes(String(klass._id))}
                  onChange={() => toggle(String(klass._id))}
                />
              ))}
            </div>
          )}

          <p className="mt-1 px-1 text-xs text-gray-500 dark:text-gray-400">
            {audience.length === 0
              ? 'Nothing ticked means the whole school.'
              : `${audience.length} ${audience.length === 1 ? 'class' : 'classes'}.`}
          </p>
        </fieldset>

        <div className="space-y-3 rounded-sm border border-gray-200 p-3 dark:border-gray-700">
          <Checkbox
            label="Transport changes that day"
            hint="Ticked, this is flagged on the parent's calendar."
            {...register('affectsTransport')}
          />

          {affectsTransport && (
            <Input
              label="What changes"
              placeholder="Buses leave at 1pm instead of 3:30pm."
              error={errors.transportNote?.message}
              {...register('transportNote')}
            />
          )}
        </div>
      </form>
    </Drawer>
  );
}

export default EventDrawer;
