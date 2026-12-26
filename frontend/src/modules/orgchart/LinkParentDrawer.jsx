import { useEffect, useState } from 'react';
import { useDispatch } from 'react-redux';
import { Trash2 } from 'lucide-react';

import { parents as parentsApi, students as studentsApi } from '../../api/resources.js';
import { useMutation } from '../../hooks/useResource.js';
import { addToast } from '../../store/uiSlice.js';
import {
  ActionIcon,
  Alert,
  Button,
  Drawer,
  EmptyState,
  LoadingState,
  Select,
} from '../../components/ui/index.js';

/**
 * Who may be telephoned about this child.
 *
 * The link is the reason a parent account exists at all: it is what decides
 * which children they see and which notifications reach them, and a child with
 * nobody attached is a child nobody can be told about. The chart flags that
 * gap, so it needs somewhere to send you when it does.
 *
 * It links an existing account rather than creating one. A parent account is a
 * login with a temporary password that has to be given to somebody, which is a
 * different job from attaching a name to a child — `PeoplePage` owns it, and
 * doing it in passing here would mean issuing a credential as a side effect of
 * filling in a form.
 *
 * Both sides of the link are written by the server in one transaction
 * (`studentService.linkParent`): `Student.parentUserIds` and
 * `User.childStudentIds` are the same fact stored twice, and a half-written
 * link is a parent who can see a child that cannot see them.
 */
export function LinkParentDrawer({ student, onClose, onSaved }) {
  const dispatch = useDispatch();

  const [options, setOptions] = useState(null);
  const [linked, setLinked] = useState(student?.parents ?? []);
  const [chosen, setChosen] = useState('');

  useEffect(() => {
    parentsApi
      .list({ limit: 100 })
      .then(({ data }) => setOptions(data))
      .catch(() => setOptions([]));
  }, []);

  const link = useMutation((parentUserId) => studentsApi.linkParent(student._id, parentUserId));
  const unlink = useMutation((parentUserId) => studentsApi.unlinkParent(student._id, parentUserId));

  const refresh = async () => {
    const fresh = await studentsApi.getDetailed(student._id).catch(() => null);
    if (fresh) setLinked(fresh.parents ?? []);
  };

  const onLink = async () => {
    if (!chosen) return;

    const result = await link.run(chosen);
    if (!result.ok) return;

    const name = options?.find((p) => p._id === chosen);
    dispatch(
      addToast({
        message: `${fullName(name)} can now be contacted about ${student.firstName}.`,
        variant: 'success',
      }),
    );
    setChosen('');
    await refresh();
    onSaved?.();
  };

  const onUnlink = async (parent) => {
    const result = await unlink.run(parent._id);
    if (!result.ok) return;

    dispatch(addToast({ message: `${fullName(parent)} unlinked.`, variant: 'success' }));
    await refresh();
    onSaved?.();
  };

  // Somebody already attached is not worth offering again.
  const available = (options ?? []).filter((p) => !linked.some((l) => l._id === p._id));
  const error = link.error ?? unlink.error;

  return (
    <Drawer
      open
      onClose={onClose}
      title={`Parents of ${student.firstName} ${student.lastName ?? ''}`.trim()}
      description="Who may be telephoned, and who sees this child in the parent app."
      size="sm"
      footer={
        <Button variant="secondary" onClick={onClose}>
          Done
        </Button>
      }
    >
      <div className="space-y-4">
        {error && (
          <Alert variant="error" correlationId={error.correlationId}>
            {error.message}
          </Alert>
        )}

        {options === null ? (
          <LoadingState label="Loading parents…" />
        ) : (
          <>
            <div className="flex items-end gap-2">
              <Select
                label="Link a parent"
                placeholder={available.length ? 'Choose an account' : 'Nobody left to link'}
                options={available.map((p) => ({ value: p._id, label: fullName(p) }))}
                value={chosen}
                disabled={!available.length}
                onChange={(e) => setChosen(e.target.value)}
                wrapperClassName="flex-1"
              />
              <Button onClick={onLink} loading={link.loading} disabled={!chosen}>
                Link
              </Button>
            </div>

            {/*
              * An account has to exist before it can be linked. Saying where to
              * make one is more use than an empty dropdown.
              */}
            {options.length === 0 && (
              <Alert variant="info">
                No parent accounts yet. Create one under Staff &amp; parents, then link it here.
              </Alert>
            )}

            <div>
              <h3 className="mb-2 text-xs font-semibold uppercase tracking-wide text-gray-500 dark:text-gray-400">
                Linked
              </h3>

              {linked.length === 0 ? (
                <EmptyState
                  title="Nobody is linked"
                  description="No one will be notified about this child."
                />
              ) : (
                <ul className="divide-y divide-gray-200 rounded-lg border border-gray-200 dark:divide-gray-700 dark:border-gray-700">
                  {linked.map((parent) => (
                    <li key={parent._id} className="flex items-center justify-between gap-2 px-3 py-2">
                      <span className="min-w-0">
                        <span className="block truncate text-sm text-gray-900 dark:text-gray-100">
                          {fullName(parent)}
                        </span>
                        {parent.email && (
                          <span className="block truncate text-xs text-gray-500 dark:text-gray-400">
                            {parent.email}
                          </span>
                        )}
                      </span>
                      <ActionIcon
                        intent="delete"
                        icon={Trash2}
                        label={`Unlink ${fullName(parent)}`}
                        loading={unlink.loading}
                        onClick={() => onUnlink(parent)}
                      />
                    </li>
                  ))}
                </ul>
              )}
            </div>
          </>
        )}
      </div>
    </Drawer>
  );
}

const fullName = (person) =>
  `${person?.firstName ?? ''} ${person?.lastName ?? ''}`.trim() || person?.email || 'Unknown';

export default LinkParentDrawer;
