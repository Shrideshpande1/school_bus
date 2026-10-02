import { useFieldArray, useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { z } from 'zod';
import { useDispatch } from 'react-redux';
import { Plus, Trash2 } from 'lucide-react';

import { classes as classesApi } from '../../api/resources.js';
import { useMutation } from '../../hooks/useResource.js';
import { addToast } from '../../store/uiSlice.js';
import { Alert, Button, Drawer, IconButton, Input } from '../../components/ui/index.js';

/**
 * A class and its sections.
 *
 * Sections are edited inline rather than on a screen of their own: nobody
 * creates "Section B" as a thing in itself, they add a second section to Grade
 * 4, and a form that made them navigate away to do it would be a form that
 * gets a class created with no sections at all.
 *
 * `level` is the ordering key, kept separate from the name so that "Nursery",
 * "LKG" and "Grade 1" sort the way a school lists them rather than
 * alphabetically. Negatives are pre-primary — that range is the server's.
 */
const schema = z.object({
  name: z.string().trim().min(1, 'Required').max(40),
  level: z.coerce
    .number({ invalid_type_error: 'Enter a number.' })
    .int('Whole numbers only.')
    .min(-5, 'Between -5 and 15.')
    .max(15, 'Between -5 and 15.'),
  academicYear: z.string().trim().max(20).optional(),
  sections: z
    .array(
      z.object({
        name: z.string().trim().min(1, 'Required').max(20),
        room: z.string().trim().max(40).optional(),
      }),
    )
    .max(26, 'A class cannot have more than 26 sections.')
    .optional(),
});

export function ClassFormModal({ record, onClose, onSaved }) {
  const dispatch = useDispatch();
  const isEdit = Boolean(record?._id);

  const {
    register,
    control,
    handleSubmit,
    setError,
    formState: { errors },
  } = useForm({
    resolver: zodResolver(schema),
    defaultValues: {
      name: record?.name ?? '',
      level: record?.level ?? '',
      academicYear: record?.academicYear ?? '',
      sections: record?.sections?.map((s) => ({ name: s.name, room: s.room ?? '' })) ?? [],
    },
  });

  const { fields, append, remove } = useFieldArray({ control, name: 'sections' });

  const save = useMutation((values) => {
    const payload = {
      name: values.name,
      level: values.level,
      ...(values.academicYear ? { academicYear: values.academicYear } : {}),
      sections: (values.sections ?? []).map((s) => ({
        name: s.name,
        ...(s.room ? { room: s.room } : {}),
      })),
    };
    return isEdit ? classesApi.update(record._id, payload) : classesApi.create(payload);
  });

  const onSubmit = async (values) => {
    const result = await save.run(values);
    if (result.ok) {
      dispatch(addToast({ message: `${values.name} saved.`, variant: 'success' }));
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
      title={isEdit ? `Edit ${record.name}` : 'Add a class'}
      footer={
        <>
          <Button variant="secondary" onClick={onClose} disabled={save.loading}>
            Cancel
          </Button>
          <Button onClick={handleSubmit(onSubmit)} loading={save.loading}>
            {isEdit ? 'Save changes' : 'Add class'}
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
          <Input
            label="Name"
            required
            hint="As your school writes it — “Grade 4”, “IV”, “LKG”."
            error={errors.name?.message}
            {...register('name')}
          />
          <Input
            label="Level"
            type="number"
            required
            hint="Sorts the list. Pre-primary can be negative."
            error={errors.level?.message}
            {...register('level')}
          />
        </div>

        <Input
          label="Academic year"
          hint="2026-27"
          error={errors.academicYear?.message}
          {...register('academicYear')}
        />

        <fieldset className="space-y-3 rounded-lg border border-gray-200 dark:border-gray-700 p-4">
          <legend className="px-1 text-sm font-medium text-gray-700 dark:text-gray-300">Sections</legend>

          {fields.length === 0 && (
            <p className="text-sm text-gray-500 dark:text-gray-400">
              No sections. A class with none is fine — students simply have no section.
            </p>
          )}

          {fields.map((field, index) => (
            <div key={field.id} className="flex items-end gap-2">
              <Input
                label={index === 0 ? 'Section' : undefined}
                aria-label={`Section ${index + 1} name`}
                placeholder="A"
                wrapperClassName="flex-1"
                error={errors.sections?.[index]?.name?.message}
                {...register(`sections.${index}.name`)}
              />
              <Input
                label={index === 0 ? 'Room' : undefined}
                aria-label={`Section ${index + 1} room`}
                placeholder="Optional"
                wrapperClassName="flex-1"
                error={errors.sections?.[index]?.room?.message}
                {...register(`sections.${index}.room`)}
              />
              <IconButton
                icon={Trash2}
                label={`Remove section ${index + 1}`}
                variant="ghost"
                onClick={() => remove(index)}
              />
            </div>
          ))}

          {errors.sections?.message && (
            <p className="text-sm text-status-danger" role="alert">
              {errors.sections.message}
            </p>
          )}

          <Button
            type="button"
            variant="secondary"
            size="sm"
            icon={Plus}
            onClick={() => append({ name: '', room: '' })}
          >
            Add section
          </Button>
        </fieldset>
      </form>
    </Drawer>
  );
}

export default ClassFormModal;
