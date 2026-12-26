import { useEffect, useState } from 'react';
import { useForm } from 'react-hook-form';
import { useDispatch } from 'react-redux';

import { classes as classesApi, teachers as teachersApi } from '../../api/resources.js';
import { useMutation } from '../../hooks/useResource.js';
import { addToast } from '../../store/uiSlice.js';
import { Alert, Button, Drawer, LoadingState, Select } from '../../components/ui/index.js';

/**
 * Who takes a section.
 *
 * The link is stored at both ends — on the section and on the teacher — and the
 * server writes both in one transaction, so this sends the section and the
 * teacher and nothing else. Sending the class back instead would mean sending
 * its other sections too, and a stale copy of those would overwrite whatever
 * somebody else had just changed.
 *
 * "Nobody" is a real choice. Taking a class teacher off a section happens, and
 * the alternative is editing the class to do it.
 */
export function AssignClassTeacherDrawer({ klass, section, current, onClose, onSaved }) {
  const dispatch = useDispatch();
  const [options, setOptions] = useState(null);

  const { register, handleSubmit, setError, formState: { errors } } = useForm({
    defaultValues: { teacherId: current?._id ?? current?.publicId ?? '' },
  });

  useEffect(() => {
    teachersApi
      .list({ limit: 100, isActive: 'true' })
      .then(({ data }) =>
        setOptions(
          data.map((t) => ({
            value: t._id,
            label: [t.title, t.firstName, t.lastName].filter(Boolean).join(' '),
          })),
        ),
      )
      .catch(() => setOptions([]));
  }, []);

  const save = useMutation((values) =>
    classesApi.setClassTeacher(klass._id ?? klass.publicId, {
      sectionId: section._id,
      teacherId: values.teacherId || null,
    }),
  );

  const onSubmit = async (values) => {
    const result = await save.run(values);

    if (result.ok) {
      const named = options?.find((o) => o.value === values.teacherId);
      dispatch(
        addToast({
          message: named
            ? `${named.label} now takes section ${section.name}.`
            : `Section ${section.name} has no class teacher.`,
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

  return (
    <Drawer
      open
      onClose={onClose}
      title={`Class teacher for section ${section.name}`}
      description={`Class ${klass.name}`}
      size="sm"
      footer={
        <>
          <Button variant="secondary" onClick={onClose} disabled={save.loading}>
            Cancel
          </Button>
          <Button onClick={handleSubmit(onSubmit)} loading={save.loading}>
            Save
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

        {options === null ? (
          <LoadingState label="Loading teachers…" />
        ) : (
          <>
            <Select
              label="Class teacher"
              placeholder="Nobody"
              hint="A section has one. Assigning somebody releases whoever held it."
              options={options}
              error={errors.teacherId?.message}
              {...register('teacherId')}
            />

            {/*
              * The hole this would otherwise leave: you cannot appoint a class
              * teacher from a school that has none, and the node that would
              * offer to create one is the node that is missing.
              */}
            {options.length === 0 && (
              <Alert variant="info">
                No teachers yet. Add one from the <strong>+</strong> button above the chart, then
                come back and attach them here.
              </Alert>
            )}
          </>
        )}
      </form>
    </Drawer>
  );
}

export default AssignClassTeacherDrawer;
