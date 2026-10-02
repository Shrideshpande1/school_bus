import { useCallback, useMemo, useState } from 'react';
import { differenceInCalendarDays, format } from 'date-fns';
import { KeyRound, Pencil, Plus, UserPlus } from 'lucide-react';

import {
  drivers as driversApi,
  caretakers as caretakersApi,
  teachers as teachersApi,
  classes as classesApi,
  parents as parentsApi,
  users as usersApi,
} from '../../api/resources.js';
import { useList, useDebounced } from '../../hooks/useResource.js';
import { usePermission } from '../../hooks/useAuth.js';
import { PERMISSIONS as P } from '../../constants/permissions.js';
import {
  Badge,
  Button,
  DataTable,
  IdCell,
  NameCell,
  PageHeader,
  RowActions,
  StatusBadge,
  Tabs,
  ConfirmDialog,
} from '../../components/ui/index.js';
import { StaffFormModal } from './StaffFormModal.jsx';
import { ClassFormModal } from './ClassFormModal.jsx';
import { AccountFormModal } from '../accounts/AccountFormModal.jsx';
import { TemporaryPasswordDialog } from '../accounts/TemporaryPasswordDialog.jsx';

/**
 * The people directory.
 *
 * Five collections that a transport office thinks of as one thing: who works
 * on the buses, who teaches the children, and who the school rings when
 * something happens. They share a screen because the question being asked is
 * usually "who is this person", not "which collection are they in".
 *
 * Each tab is gated independently. A contractor administrator sees drivers and
 * caretakers and nothing else, and the tab strip reflects that rather than
 * showing them a row of 403s.
 */

const PANEL_ID = 'people-panel';

/** Expiry colouring, used on every compliance date here. */
function ExpiryBadge({ date, label }) {
  if (!date) {
    return (
      <span className="text-gray-400 dark:text-gray-500" title={`${label} not recorded`}>
        —
      </span>
    );
  }

  const days = differenceInCalendarDays(new Date(date), new Date());
  const formatted = format(new Date(date), 'd MMM yyyy');

  // Expired is a hard stop; a month's warning is enough to renew a licence.
  if (days < 0) return <Badge tone="danger" dot>{`Expired ${formatted}`}</Badge>;
  if (days <= 30) return <Badge tone="warn" dot>{formatted}</Badge>;
  return <span className="text-gray-700 dark:text-gray-300">{formatted}</span>;
}

const fullName = (person) => `${person.firstName ?? ''} ${person.lastName ?? ''}`.trim();

const employment = (person) =>
  person.employmentType === 'CONTRACTOR'
    ? (person.contractorId?.name ?? 'Contractor')
    : 'School';

export function PeoplePage() {
  const { can } = usePermission();

  /** Only the tabs this user may actually read. */
  const tabs = useMemo(
    () =>
      [
        { value: 'drivers', label: 'Drivers', permission: P.DRIVER_VIEW },
        { value: 'caretakers', label: 'Caretakers', permission: P.CARETAKER_VIEW },
        { value: 'teachers', label: 'Teachers', permission: P.TEACHER_VIEW },
        { value: 'classes', label: 'Classes', permission: P.CLASS_VIEW },
        { value: 'parents', label: 'Parents', permission: P.PARENT_VIEW },
      ].filter((tab) => can(tab.permission)),
    [can],
  );

  const [tab, setTab] = useState(() => tabs[0]?.value);

  // A permission can disappear mid-session when a system admin switches school.
  const active = tabs.some((t) => t.value === tab) ? tab : tabs[0]?.value;

  if (!active) {
    return (
      <PageHeader
        title="People"
        description="You do not have access to any of the staff or family directories."
      />
    );
  }

  return (
    <div className="space-y-4">
      <PageHeader title="People" description="Crew, teaching staff, classes and families" />

      <Tabs tabs={tabs} value={active} onChange={setTab} label="Directories" panelId={PANEL_ID} />

      <div id={PANEL_ID} role="tabpanel" aria-labelledby={`tab-${active}`} tabIndex={-1}>
        {active === 'drivers' && <StaffTab key="drivers" {...STAFF.drivers} />}
        {active === 'caretakers' && <StaffTab key="caretakers" {...STAFF.caretakers} />}
        {active === 'teachers' && <StaffTab key="teachers" {...STAFF.teachers} />}
        {active === 'classes' && <ClassesTab />}
        {active === 'parents' && <ParentsTab />}
      </div>
    </div>
  );
}

/* -------------------------------------------------------------------------- */
/* Drivers, caretakers, teachers                                              */
/* -------------------------------------------------------------------------- */

/**
 * The three staff directories differ in their columns, not their behaviour.
 * Declaring them keeps the search, pagination and permission wiring in one
 * place; the columns are the part that is genuinely different.
 */
const STAFF = {
  drivers: {
    kind: 'drivers',
    api: driversApi,
    title: 'driver',
    searchPlaceholder: 'Search drivers',
    emptyTitle: 'No drivers yet',
    emptyDescription:
      'Add the people who drive your buses. A driver must exist here before a trip can name them.',
    permissions: { create: P.DRIVER_CREATE, update: P.DRIVER_UPDATE },
    columns: [
      {
        key: 'licence',
        header: 'Licence',
        render: (d) => (
          <div className="space-y-0.5">
            <p className="font-mono text-xs text-gray-600 dark:text-gray-300">{d.licenceNumber ?? '—'}</p>
            <ExpiryBadge date={d.licenceExpiresOn} label="Licence expiry" />
          </div>
        ),
      },
      {
        key: 'medical',
        header: 'Medical',
        hideOnMobile: true,
        render: (d) => <ExpiryBadge date={d.medicalExpiresOn} label="Medical expiry" />,
      },
    ],
  },

  caretakers: {
    kind: 'caretakers',
    api: caretakersApi,
    title: 'caretaker',
    searchPlaceholder: 'Search caretakers',
    emptyTitle: 'No caretakers yet',
    emptyDescription:
      'Caretakers ride with the children and confirm boarding. Add them here before assigning one to a trip.',
    permissions: { create: P.CARETAKER_CREATE, update: P.CARETAKER_UPDATE },
    columns: [
      {
        key: 'verification',
        header: 'Police verification',
        render: (c) => (
          <ExpiryBadge date={c.policeVerificationExpiresOn} label="Police verification" />
        ),
      },
      {
        key: 'firstAid',
        header: 'First aid',
        hideOnMobile: true,
        render: (c) => <ExpiryBadge date={c.firstAidExpiresOn} label="First aid expiry" />,
      },
    ],
  },

  teachers: {
    kind: 'teachers',
    api: teachersApi,
    title: 'teacher',
    searchPlaceholder: 'Search teachers',
    emptyTitle: 'No teachers yet',
    emptyDescription: 'Teaching staff are listed here so a class can name the teacher responsible for it.',
    permissions: { create: P.TEACHER_CREATE, update: P.TEACHER_UPDATE },
    noEmployment: true,
    columns: [
      {
        key: 'email',
        header: 'Email',
        render: (t) => <span className="text-gray-700 dark:text-gray-300">{t.email ?? '—'}</span>,
      },
      {
        key: 'code',
        header: 'Employee code',
        hideOnMobile: true,
        render: (t) => (t.employeeCode ? <IdCell value={t.employeeCode} /> : <span className="text-gray-400 dark:text-gray-500">—</span>),
      },
    ],
  },
};

function StaffTab({
  kind,
  api,
  title,
  columns,
  permissions,
  loginRole,
  searchPlaceholder,
  emptyTitle,
  emptyDescription,
  noEmployment,
}) {
  const { can } = usePermission();
  const [search, setSearch] = useState('');
  const [editing, setEditing] = useState(null);
  /** The staff record we are minting a sign-in account for, if any. */
  const [creatingLogin, setCreatingLogin] = useState(null);
  const [issued, setIssued] = useState(null);
  const debouncedSearch = useDebounced(search);

  const fetcher = useCallback((query) => api.list({ ...query, q: debouncedSearch }), [api, debouncedSearch]);
  const { items, meta, loading, error, isEmpty, setPage, setFilter, query, reload } =
    useList(fetcher);

  const addButton = can(permissions.create) && (
    <Button icon={Plus} onClick={() => setEditing({})}>
      Add {title}
    </Button>
  );

  const allColumns = [
    {
      key: 'name',
      header: 'Name',
      render: (person) => <NameCell title={fullName(person)} subtitle={person.phone} />,
    },
    ...(noEmployment
      ? []
      : [
          {
            key: 'employment',
            header: 'Employed by',
            hideOnMobile: true,
            render: (person) => <span className="text-gray-700 dark:text-gray-300">{employment(person)}</span>,
          },
        ]),
    ...columns,
    {
      key: 'status',
      header: 'Status',
      render: (person) => <StatusBadge status={person.isActive === false ? 'INACTIVE' : 'ACTIVE'} />,
    },
    {
      key: 'actions',
      header: '',
      align: 'right',
      hideOnMobile: true,
      render: (person) => (
        <RowActions>
          {/*
            A staff record and a sign-in account are separate things: most
            schools have people on the roster who never open the app. This is
            how the ones who need it get in.
          */}
          {loginRole && can(P.USER_CREATE) && (
            <Button
              variant="ghost"
              size="sm"
              icon={UserPlus}
              aria-label={`Create a login for ${fullName(person)}`}
              onClick={() => setCreatingLogin(person)}
            >
              Login
            </Button>
          )}
          {can(permissions.update) && (
            <Button
              variant="ghost"
              size="sm"
              icon={Pencil}
              aria-label={`Edit ${fullName(person)}`}
              onClick={() => setEditing(person)}
            >
              Edit
            </Button>
          )}
        </RowActions>
      ),
    },
  ];

  return (
    <div className="space-y-4">
      <div className="flex justify-end">{addButton}</div>

      <DataTable
        columns={allColumns}
        items={items}
        meta={meta}
        loading={loading}
        error={error}
        isEmpty={isEmpty}
        onPage={setPage}
        sort={query.sort}
        onSort={(next) => setFilter({ sort: next })}
        onRefresh={reload}
        refreshing={loading}
        onRetry={reload}
        onSearch={setSearch}
        searchValue={search}
        searchPlaceholder={searchPlaceholder}
        emptyTitle={emptyTitle}
        emptyDescription={emptyDescription}
        emptyAction={addButton}
      />

      {editing && (
        <StaffFormModal
          kind={kind}
          api={api}
          title={title}
          record={editing._id ? editing : null}
          onClose={() => setEditing(null)}
          onSaved={() => {
            setEditing(null);
            reload();
          }}
        />
      )}

      {creatingLogin && (
        <AccountFormModal
          lockedRole={loginRole}
          staffId={creatingLogin._id}
          staffName={fullName(creatingLogin)}
          onClose={() => setCreatingLogin(null)}
          onCreated={(data) => {
            setCreatingLogin(null);
            setIssued(data);
          }}
        />
      )}

      {issued && (
        <TemporaryPasswordDialog
          title="Account created"
          name={`${issued.user.firstName} ${issued.user.lastName ?? ''}`.trim()}
          email={issued.user.email}
          password={issued.temporaryPassword}
          onClose={() => setIssued(null)}
        />
      )}
    </div>
  );
}

/* -------------------------------------------------------------------------- */
/* Classes                                                                    */
/* -------------------------------------------------------------------------- */

function ClassesTab() {
  const { can } = usePermission();
  const [search, setSearch] = useState('');
  const [editing, setEditing] = useState(null);
  const debouncedSearch = useDebounced(search);

  const fetcher = useCallback(
    (query) => classesApi.list({ ...query, q: debouncedSearch, sort: 'level' }),
    [debouncedSearch],
  );
  const { items, meta, loading, error, isEmpty, setPage, setFilter, query, reload } =
    useList(fetcher);

  const addButton = can(P.CLASS_CREATE) && (
    <Button icon={Plus} onClick={() => setEditing({})}>
      Add class
    </Button>
  );

  const columns = [
    {
      key: 'name',
      header: 'Class',
      render: (c) => <NameCell title={c.name} subtitle={c.academicYear} />,
    },
    {
      key: 'sections',
      header: 'Sections',
      render: (c) =>
        c.sections?.length ? (
          <div className="flex flex-wrap gap-1">
            {c.sections.map((section) => (
              <Badge key={section._id ?? section.name} tone="idle">
                {section.name}
              </Badge>
            ))}
          </div>
        ) : (
          <span className="text-gray-400 dark:text-gray-500">None</span>
        ),
    },
    {
      key: 'level',
      header: 'Level',
      hideOnMobile: true,
      render: (c) => <span className="tabular-nums text-gray-700 dark:text-gray-300">{c.level}</span>,
    },
    {
      key: 'status',
      header: 'Status',
      render: (c) => <StatusBadge status={c.isActive === false ? 'INACTIVE' : 'ACTIVE'} />,
    },
    {
      key: 'actions',
      header: '',
      align: 'right',
      hideOnMobile: true,
      render: (c) =>
        can(P.CLASS_UPDATE) && (
          <RowActions>
            <Button
              variant="ghost"
              size="sm"
              icon={Pencil}
              aria-label={`Edit ${c.name}`}
              onClick={() => setEditing(c)}
            >
              Edit
            </Button>
          </RowActions>
        ),
    },
  ];

  return (
    <div className="space-y-4">
      <div className="flex justify-end">{addButton}</div>

      <DataTable
        columns={columns}
        items={items}
        meta={meta}
        loading={loading}
        error={error}
        isEmpty={isEmpty}
        onPage={setPage}
        sort={query.sort}
        onSort={(next) => setFilter({ sort: next })}
        onRefresh={reload}
        refreshing={loading}
        onRetry={reload}
        onSearch={setSearch}
        searchValue={search}
        searchPlaceholder="Search classes"
        emptyTitle="No classes yet"
        emptyDescription="Students belong to a class, so add these before importing students."
        emptyAction={addButton}
      />

      {editing && (
        <ClassFormModal
          record={editing._id ? editing : null}
          onClose={() => setEditing(null)}
          onSaved={() => {
            setEditing(null);
            reload();
          }}
        />
      )}
    </div>
  );
}

/* -------------------------------------------------------------------------- */
/* Parents                                                                    */
/* -------------------------------------------------------------------------- */

/**
 * Parent accounts, and the children each one may watch.
 *
 * The unlinked parent is what this screen is really for. An account with no
 * children sees nothing when they sign in and receives no boarding
 * notification at all, and without a list like this the school finds out when
 * the parent rings to complain — so "No children linked" is called out in
 * amber rather than left as an empty cell.
 */
function ParentsTab() {
  const { can } = usePermission();
  const [search, setSearch] = useState('');
  const [editing, setEditing] = useState(null);
  const [issued, setIssued] = useState(null);
  const [resetting, setResetting] = useState(null);
  const debouncedSearch = useDebounced(search);

  const fetcher = useCallback((query) => parentsApi.list({ ...query, q: debouncedSearch }), [debouncedSearch]);
  const { items, meta, loading, error, isEmpty, setPage, setFilter, query, reload } =
    useList(fetcher);

  const addButton = can(P.USER_CREATE) && (
    <Button icon={Plus} onClick={() => setEditing({})}>
      Add parent
    </Button>
  );

  /**
   * With email delivery deferred there is no self-service reset, so this is how
   * a parent who has forgotten their password gets back in. It ends every open
   * session, so it is confirmed rather than a one-click row action.
   */
  const resetPassword = async (parent) => {
    const data = await usersApi.resetPassword(parent._id);
    setResetting(null);
    setIssued(data);
    reload();
  };

  const columns = [
    {
      key: 'name',
      header: 'Parent',
      render: (p) => <NameCell title={fullName(p)} subtitle={p.email} />,
    },
    {
      key: 'children',
      header: 'Children',
      render: (p) =>
        p.children?.length ? (
          <div className="flex flex-wrap gap-1">
            {p.children.map((child) => (
              <Badge key={child._id} tone="idle">
                {`${child.firstName} ${child.lastName ?? ''}`.trim()}
              </Badge>
            ))}
          </div>
        ) : (
          <Badge tone="warn" dot>
            No children linked
          </Badge>
        ),
    },
    {
      key: 'phone',
      header: 'Phone',
      hideOnMobile: true,
      render: (p) => <span className="text-gray-700 dark:text-gray-300">{p.phone ?? '—'}</span>,
    },
    {
      key: 'lastLogin',
      header: 'Last signed in',
      hideOnMobile: true,
      render: (p) =>
        p.lastLoginAt ? (
          <span className="text-gray-700 dark:text-gray-300">{format(new Date(p.lastLoginAt), 'd MMM yyyy')}</span>
        ) : (
          <span className="text-gray-400 dark:text-gray-500">Never</span>
        ),
    },
    {
      key: 'status',
      header: 'Status',
      render: (p) => <StatusBadge status={p.status ?? 'ACTIVE'} />,
    },
    {
      key: 'actions',
      header: '',
      align: 'right',
      hideOnMobile: true,
      render: (parent) =>
        can(P.USER_UPDATE) && (
          <RowActions>
            <Button
              variant="ghost"
              size="sm"
              icon={KeyRound}
              aria-label={`Reset the password for ${fullName(parent)}`}
              onClick={() => setResetting(parent)}
            >
              Reset
            </Button>
            <Button
              variant="ghost"
              size="sm"
              icon={Pencil}
              aria-label={`Edit ${fullName(parent)}`}
              onClick={() => setEditing(parent)}
            >
              Edit
            </Button>
          </RowActions>
        ),
    },
  ];

  return (
    <div className="space-y-4">
      <div className="flex justify-end">{addButton}</div>

      <DataTable
        columns={columns}
        items={items}
        meta={meta}
        loading={loading}
        error={error}
        isEmpty={isEmpty}
        onPage={setPage}
        sort={query.sort}
        onSort={(next) => setFilter({ sort: next })}
        onRefresh={reload}
        refreshing={loading}
        onRetry={reload}
        onSearch={setSearch}
        searchValue={search}
        searchPlaceholder="Search parents"
        emptyTitle="No parent accounts yet"
        emptyDescription="Create an account for each family, and link it to their children — that link is what lets them watch the right bus."
        emptyAction={addButton}
      />

      {editing && (
        <AccountFormModal
          lockedRole="PARENT"
          account={editing._id ? editing : null}
          onClose={() => setEditing(null)}
          onCreated={(data) => {
            setEditing(null);
            setIssued(data);
            reload();
          }}
          onSaved={() => {
            setEditing(null);
            reload();
          }}
        />
      )}

      {resetting && (
        <ConfirmDialog
          open
          title={`Reset the password for ${fullName(resetting)}?`}
          confirmLabel="Reset password"
          variant="danger"
          onClose={() => setResetting(null)}
          onConfirm={() => resetPassword(resetting)}
        >
          They will be signed out everywhere and will need the new temporary password to get back
          in. You will see it once.
        </ConfirmDialog>
      )}

      {issued && (
        <TemporaryPasswordDialog
          title={issued.user.status === 'PENDING_INVITE' ? 'Password reset' : 'Account created'}
          name={`${issued.user.firstName} ${issued.user.lastName ?? ''}`.trim()}
          email={issued.user.email}
          password={issued.temporaryPassword}
          onClose={() => setIssued(null)}
        />
      )}
    </div>
  );
}

export default PeoplePage;
