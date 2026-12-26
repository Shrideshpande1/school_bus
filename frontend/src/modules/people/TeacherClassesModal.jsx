import { useEffect, useMemo, useState } from 'react';
import { useDispatch } from 'react-redux';

import { teachers as teachersApi, classes as classesApi } from '../../api/resources.js';
import { useMutation } from '../../hooks/useResource.js';
import { addToast } from '../../store/uiSlice.js';
import {
  Alert,
  Button,
  Checkbox,
  Drawer,
  EmptyState,
  ErrorState,
  LoadingState,
} from '../../components/ui/index.js';

/**
 * Which classes a teacher is responsible for.
 *
 * This is the switch that decides whether a teacher signs in to their class
 * list or to an empty screen: `classScopeFor` on the server reads exactly this
 * and nothing else. A teacher with no entry here is scoped to nothing, which
 * is deliberate — a new teacher must be given their classes rather than
 * inheriting the school.
 *
 * Edited on its own rather than as fields on the teacher form, the same way a
 * student's bus is: it is a relationship between two directories, it carries
 * its own audit entry, and it is not a thing to change by accident while
 * correcting a phone number.
 *
 * The whole set is sent on save. Responsibility for a class is a short list an
 * administrator reads off the screen and corrects as a whole, and sending
 * deltas would make "remove the last one" unexpressible.
 */
export function TeacherClassesModal({ teacher, onClose, onSaved }) {
  const dispatch = useDispatch();

  const [classes, setClasses] = useState(null);
  const [loadError, setLoadError] = useState(null);

  /** Keyed `classId:sectionId` — a section is only meaningful with its class. */
  const [selected, setSelected] = useState(() => {
    const initial = new Map();
    for (const a of teacher.assignments ?? []) {
      initial.set(`${a.classId}:${a.sectionId ?? ''}`, Boolean(a.isClassTeacher));
    }
    return initial;
  });

  const load = () => {
    setLoadError(null);
    classesApi
      .list({ limit: 100, sort: 'level' })
      .then(({ data }) => setClasses(data))
      .catch((err) => setLoadError(err));
  };

  useEffect(load, []);

  /*
   * One row per class and per section. A teacher may be responsible for a whole
   * class — "Grade 5", every section — or for one section of it, so both are
   * offered rather than forcing the choice into sections only.
   */
  const rows = useMemo(() => {
    if (!classes) return [];
    return classes.flatMap((cls) => [
      { key: `${cls._id}:`, classId: cls._id, sectionId: null, label: cls.name, whole: true },
      ...(cls.sections ?? []).map((section) => ({
        key: `${cls._id}:${section._id}`,
        classId: cls._id,
        sectionId: section._id,
        label: `${cls.name} — ${section.name}`,
        whole: false,
      })),
    ]);
  }, [classes]);

  const toggle = (key) =>
    setSelected((current) => {
      const next = new Map(current);
      if (next.has(key)) next.delete(key);
      else next.set(key, false);
      return next;
    });

  const setClassTeacher = (key, value) =>
    setSelected((current) => {
      const next = new Map(current);
      if (next.has(key)) next.set(key, value);
      return next;
    });

  const save = useMutation(() =>
    teachersApi.setAssignments(
      teacher._id,
      [...selected.entries()].map(([key, isClassTeacher]) => {
        const [classId, sectionId] = key.split(':');
        return { classId, sectionId: sectionId || null, isClassTeacher };
      }),
    ),
  );

  const onSubmit = async () => {
    const result = await save.run();
    if (!result.ok) return;

    dispatch(
      addToast({
        message: selected.size
          ? `${teacher.firstName} now has ${selected.size} ${selected.size === 1 ? 'class' : 'classes'}.`
          : `${teacher.firstName} has no classes and will see an empty class list.`,
        variant: selected.size ? 'success' : 'info',
      }),
    );
    onSaved();
  };

  const name = [teacher.firstName, teacher.lastName].filter(Boolean).join(' ');

  return (
    <Drawer
      open
      onClose={onClose}
      title={`Classes for ${name}`}
      description="A teacher sees the children in these classes, and no others."
      size="md"
      footer={
        <>
          <Button variant="secondary" onClick={onClose} disabled={save.loading}>
            Cancel
          </Button>
          <Button onClick={onSubmit} loading={save.loading} disabled={!classes}>
            Save classes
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
          Said before the save rather than after: an administrator clearing the
          last class is usually mid-edit, not finished, and the consequence is
          invisible from this screen.
        */}
        {classes && selected.size === 0 && (
          <Alert variant="warning">
            With no classes, {teacher.firstName} signs in to an empty class list.
          </Alert>
        )}

        {loadError && <ErrorState error={loadError} onRetry={load} />}
        {!classes && !loadError && <LoadingState label="Loading classes" />}

        {classes && rows.length === 0 && (
          <EmptyState
            title="No classes yet"
            description="Create a class on the Classes tab before assigning one to a teacher."
          />
        )}

        {rows.length > 0 && (
          <ul className="divide-y divide-gray-100 dark:divide-gray-700">
            {rows.map((row) => {
              const checked = selected.has(row.key);
              return (
                <li key={row.key} className={row.whole ? 'py-2' : 'py-2 pl-6'}>
                  <Checkbox
                    label={row.label}
                    hint={row.whole ? 'The whole class, every section' : undefined}
                    checked={checked}
                    onChange={() => toggle(row.key)}
                  />
                  {/*
                    Class teacher is a property of the responsibility, not of
                    the person: the same teacher may be class teacher of one
                    class and a subject teacher in another.
                  */}
                  {checked && (
                    <div className="mt-1.5 pl-6.5">
                      <Checkbox
                        label="Class teacher"
                        checked={selected.get(row.key) === true}
                        onChange={(e) => setClassTeacher(row.key, e.target.checked)}
                      />
                    </div>
                  )}
                </li>
              );
            })}
          </ul>
        )}
      </div>
    </Drawer>
  );
}

export default TeacherClassesModal;
