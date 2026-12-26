import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { z } from 'zod';
import { useDispatch } from 'react-redux';

import { calendar as calendarApi } from '../../api/resources.js';
import { useMutation } from '../../hooks/useResource.js';
import { addToast } from '../../store/uiSlice.js';
import { Alert, Button, Checkbox, Drawer, Input, Select, Textarea } from '../../components/ui/index.js';
import { HOLIDAY_KINDS } from './calendarLook.js';

/**
 * Declare a holiday.
 *
 * The one field that is not calendar bookkeeping is `affectsTransport`: a
 * holiday the buses stop for is the normal case, so it is checked by default
 * and the exception — a working Saturday the office still calls a holiday, an
 * exam day with no classes but a full bus roster — is what someone has to
 * untick deliberately (`SC-27`).
 *
 * The end date is optional because most holidays are one day. Supplying one
 * makes it a vacation, and the server refuses a range that ends before it
 * starts rather than storing a holiday nobody can be on.
 */
const schema = z
  .object({
    name: z.string().trim().min(1, 'Required').max(160),
    kind: z.enum(['PUBLIC', 'SCHOOL', 'VACATION', 'EXAM', 'WEATHER', 'OTHER']),
    date: z.string().min(1, 'Required'),
    endDate: z.string().optional(),
    affectsTransport: z.boolean(),
    note: z.string().trim().max(500).optional(),
  })
  .refine((d) => !d.endDate || d.endDate >= d.date, {
    message: 'A holiday cannot end before it starts.',
    path: ['endDate'],
  });

export function HolidayDrawer({ onClose, onSaved }) {
  const dispatch = useDispatch();

  const {
    register,
    handleSubmit,
    setError,
    formState: { errors },
  } = useForm({
    resolver: zodResolver(schema),
    defaultValues: {
      name: '',
      kind: 'PUBLIC',
      date: '',
      endDate: '',
      affectsTransport: true,
      note: '',
    },
  });

  const save = useMutation((body) => calendarApi.declareHoliday(body));

  const onSubmit = async (values) => {
    const result = await save.run({
      ...values,
      // An empty date input is the absence of an end date, not a bad one.
      endDate: values.endDate || null,
      note: values.note || undefined,
    });

    if (result.ok) {
      dispatch(addToast({ message: `${values.name} declared.`, variant: 'success' }));
      onSaved();
      return;
    }

    for (const [field, message] of Object.entries(result.error.fieldErrors ?? {})) {
      setError(field, { message });
    }
  };

  return (
    <Drawer
      open
      onClose={onClose}
      title="Declare a holiday"
      description="Puts the day on every parent's calendar and keeps the buses off the road."
      footer={
        <>
          <Button variant="cancel" onClick={onClose} disabled={save.loading}>
            Cancel
          </Button>
          <Button onClick={handleSubmit(onSubmit)} loading={save.loading}>
            Declare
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

        <Input
          label="Name"
          placeholder="Independence Day"
          required
          error={errors.name?.message}
          {...register('name')}
        />

        <Select
          label="Kind"
          required
          options={HOLIDAY_KINDS}
          error={errors.kind?.message}
          {...register('kind')}
        />

        <div className="grid gap-4 sm:grid-cols-2">
          <Input
            label="Date"
            type="date"
            required
            error={errors.date?.message}
            {...register('date')}
          />
          <Input
            label="Last day"
            type="date"
            hint="Only for a run of days, such as a vacation."
            error={errors.endDate?.message}
            {...register('endDate')}
          />
        </div>

        <Checkbox
          label="The buses do not run"
          hint="Leave this on unless transport operates as normal that day. The trip generator reads it."
          {...register('affectsTransport')}
        />

        <Textarea
          label="Note"
          rows={3}
          placeholder="Anything parents should know about the day."
          error={errors.note?.message}
          {...register('note')}
        />
      </form>
    </Drawer>
  );
}

export default HolidayDrawer;
