import { useMemo } from 'react';
import { useFieldArray, useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { z } from 'zod';
import { useDispatch } from 'react-redux';
import { Plus, Trash2 } from 'lucide-react';

import { calendar as calendarApi } from '../../api/resources.js';
import { useMutation } from '../../hooks/useResource.js';
import { addToast } from '../../store/uiSlice.js';
import {
  ActionIcon,
  Alert,
  Button,
  Checkbox,
  Drawer,
  Input,
  Select,
} from '../../components/ui/index.js';
import { numberPeriods, WEEKDAYS } from './calendarLook.js';

/**
 * Publish a class's week.
 *
 * Publishing supersedes rather than edits — the server has no PATCH for a
 * timetable — so this drawer always sends a whole week, and revising one
 * opens it prefilled with the current version. That is why there is no
 * "save draft": a timetable that exists is a timetable a parent is reading
 * (`TE-05`, `SC-31`).
 *
 * Period numbers are not typed. They fall out of the order the rows sit in
 * within their own day, which is what "third period" means anyway, and a
 * number somebody has to keep in step with a list they are reordering is a
 * number that will eventually disagree with it.
 */
const time = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, 'HH:mm');

const periodSchema = z
  .object({
    day: z.enum(['MON', 'TUE', 'WED', 'THU', 'FRI', 'SAT', 'SUN']),
    startTime: time,
    endTime: time,
    subject: z.string().trim().min(1, 'Required').max(80),
    teacherName: z.string().trim().max(120).optional(),
    room: z.string().trim().max(40).optional(),
    isBreak: z.boolean().optional(),
  })
  .refine((p) => p.endTime > p.startTime, {
    message: 'Ends before it starts.',
    path: ['endTime'],
  });

const schema = z.object({
  classId: z.string().min(1, 'Choose a class'),
  changeNote: z.string().trim().max(300).optional(),
  periods: z.array(periodSchema).min(1, 'A timetable needs at least one period.').max(100),
});

const BLANK = {
  day: 'MON',
  startTime: '',
  endTime: '',
  subject: '',
  teacherName: '',
  room: '',
  isBreak: false,
};

export function TimetableDrawer({ initial, classes = [], onClose, onSaved }) {
  const dispatch = useDispatch();
  const isRevision = Boolean(initial?.classId);

  const classOptions = useMemo(
    () => classes.map((c) => ({ value: String(c._id), label: `Class ${c.name}` })),
    [classes],
  );

  const {
    register,
    control,
    handleSubmit,
    watch,
    setError,
    formState: { errors },
  } = useForm({
    resolver: zodResolver(schema),
    defaultValues: {
      classId: initial?.classId ?? '',
      changeNote: '',
      periods: (initial?.periods ?? []).length
        ? initial.periods.map((p) => ({
            day: p.day,
            startTime: p.startTime,
            endTime: p.endTime,
            subject: p.subject,
            teacherName: p.teacherName ?? '',
            room: p.room ?? '',
            isBreak: Boolean(p.isBreak),
          }))
        : [{ ...BLANK }],
    },
  });

  const { fields, append, remove } = useFieldArray({ control, name: 'periods' });
  const rows = watch('periods');

  const save = useMutation((body) => calendarApi.publishTimetable(body));

  const onSubmit = async (values) => {
    const periods = numberPeriods(values.periods).map((p) => ({
      ...p,
      // Blank optional text is the absence of a value, not an empty one.
      teacherName: p.teacherName || undefined,
      room: p.room || undefined,
      isBreak: Boolean(p.isBreak),
    }));

    const result = await save.run({
      classId: values.classId,
      periods,
      changeNote: values.changeNote || undefined,
    });

    if (result.ok) {
      dispatch(
        addToast({
          message: isRevision ? 'Revision published.' : 'Timetable published.',
          variant: 'success',
        }),
      );
      onSaved();
      return;
    }

    for (const [field, message] of Object.entries(result.error.fieldErrors ?? {})) {
      setError(field, { message });
    }
  };

  /** Adding a row continues the day being worked on, not Monday again. */
  const addRow = () => append({ ...BLANK, day: rows?.[rows.length - 1]?.day ?? 'MON' });

  return (
    <Drawer
      open
      onClose={onClose}
      title={isRevision ? 'Publish a revision' : 'Publish a timetable'}
      description="A revision supersedes the current week; the old one is kept so a parent can see it changed."
      size="xl"
      footer={
        <>
          <Button variant="cancel" onClick={onClose} disabled={save.loading}>
            Cancel
          </Button>
          <Button onClick={handleSubmit(onSubmit)} loading={save.loading}>
            Publish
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
            label="Class"
            required
            placeholder="Choose a class"
            options={classOptions}
            disabled={isRevision}
            error={errors.classId?.message}
            {...register('classId')}
          />
          <Input
            label="What changed"
            placeholder="Games moved to Thursday"
            hint="Shown to parents beside the new version."
            error={errors.changeNote?.message}
            {...register('changeNote')}
          />
        </div>

        <div>
          <div className="mb-2 flex items-center justify-between gap-2">
            <h3 className="text-xs font-semibold uppercase tracking-wide text-gray-500 dark:text-gray-400">
              Periods
            </h3>
            <Button size="sm" variant="secondary" icon={Plus} onClick={addRow}>
              Add a period
            </Button>
          </div>

          {errors.periods?.message && (
            <p role="alert" className="mb-2 text-xs text-status-danger">
              {errors.periods.message}
            </p>
          )}

          <ul className="space-y-2">
            {fields.map((field, index) => (
              <li
                key={field.id}
                className="rounded-sm border border-gray-200 p-3 dark:border-gray-700"
              >
                <div className="flex items-start gap-2">
                  <div className="grid min-w-0 flex-1 gap-3 sm:grid-cols-[7rem_6rem_6rem_1fr]">
                    <Select
                      label="Day"
                      options={WEEKDAYS.map((d) => ({ value: d.value, label: d.short }))}
                      error={errors.periods?.[index]?.day?.message}
                      {...register(`periods.${index}.day`)}
                    />
                    <Input
                      label="From"
                      type="time"
                      error={errors.periods?.[index]?.startTime?.message}
                      {...register(`periods.${index}.startTime`)}
                    />
                    <Input
                      label="To"
                      type="time"
                      error={errors.periods?.[index]?.endTime?.message}
                      {...register(`periods.${index}.endTime`)}
                    />
                    <Input
                      label="Subject"
                      placeholder="Mathematics"
                      error={errors.periods?.[index]?.subject?.message}
                      {...register(`periods.${index}.subject`)}
                    />
                  </div>

                  <ActionIcon
                    intent="delete"
                    icon={Trash2}
                    label={`Remove period ${index + 1}`}
                    disabled={fields.length === 1}
                    onClick={() => remove(index)}
                  />
                </div>

                <div className="mt-3 grid gap-3 sm:grid-cols-[1fr_1fr_auto] sm:items-center">
                  <Input
                    label="Taken by"
                    placeholder="Mrs Kulkarni"
                    error={errors.periods?.[index]?.teacherName?.message}
                    {...register(`periods.${index}.teacherName`)}
                  />
                  <Input
                    label="Room"
                    placeholder="Lab 2"
                    error={errors.periods?.[index]?.room?.message}
                    {...register(`periods.${index}.room`)}
                  />
                  <Checkbox
                    label="Break"
                    className="sm:pt-2"
                    {...register(`periods.${index}.isBreak`)}
                  />
                </div>
              </li>
            ))}
          </ul>
        </div>
      </form>
    </Drawer>
  );
}

export default TimetableDrawer;
