import { useEffect, useState } from 'react';

import {
  buses as busesApi,
  caretakers as caretakersApi,
  classes as classesApi,
  contractors as contractorsApi,
  drivers as driversApi,
  routes as routesApi,
  students as studentsApi,
  teachers as teachersApi,
} from '../../api/resources.js';
import { ROLES } from '../../constants/roles.js';
import { LoadingState } from '../../components/ui/index.js';

import { BusFormModal } from '../buses/BusFormModal.jsx';
import { BusDevicesDrawer } from '../buses/BusDevicesDrawer.jsx';
import { AssignCrewDrawer } from '../buses/AssignCrewDrawer.jsx';
import { ContractorFormModal } from '../contractors/ContractorFormModal.jsx';
import { RouteFormModal } from '../routes/RouteFormModal.jsx';
import { StopFormModal } from '../routes/StopFormModal.jsx';
import { ClassFormModal } from '../people/ClassFormModal.jsx';
import { StaffFormModal } from '../people/StaffFormModal.jsx';
import { AccountFormModal } from '../accounts/AccountFormModal.jsx';
import { TeacherClassesModal } from '../people/TeacherClassesModal.jsx';
import { StudentFormModal } from '../students/StudentFormModal.jsx';
import { AssignTransportModal } from '../students/AssignTransportModal.jsx';
import { TransportHistoryModal } from '../students/TransportHistoryModal.jsx';
import { LinkParentDrawer } from './LinkParentDrawer.jsx';
import { AssignClassTeacherDrawer } from './AssignClassTeacherDrawer.jsx';
import { ACTION } from './nodeActions.js';

/**
 * The forms the chart opens, and the records they need.
 *
 * Every one of these already existed and is the same component the list screens
 * use — so a bus added from the tree and a bus added from the fleet page are
 * validated identically, and there is one place to fix when a field changes.
 *
 * Two things make this worth a module of its own rather than a switch inside
 * the page. The tree only has a *node* — a label, a kind and a public id — and
 * the forms want records, so something has to fetch them. And a node's record
 * is often its parent's: adding a student to a class means opening the student
 * form with that class pre-chosen, which is the entire reason the tree is
 * quicker than the list screens.
 */

/** Which API a node's own record comes from, by kind. */
const SOURCE = {
  BUS: busesApi,
  CLASS: classesApi,
  CONTRACTOR: contractorsApi,
  ROUTE: routesApi,
  STUDENT: studentsApi,
  TEACHER: teachersApi,
};

/**
 * The class list, in the shape `StudentFormModal` expects.
 *
 * `null` while it is still arriving, and the callers wait for it. A `<select>`
 * cannot hold a value that is not among its options, so rendering the form
 * before the list lands means the browser quietly resets the class back to the
 * placeholder — and a student added from inside a section arrives with neither
 * the class nor the section the node named, which is the whole reason to add
 * them from there. React Hook Form reads `defaultValues` once, so there is no
 * second chance to set it.
 */
function useClassOptions() {
  const [options, setOptions] = useState(null);

  useEffect(() => {
    classesApi
      .list({ limit: 100 })
      .then(({ data }) =>
        setOptions(data.map((c) => ({ value: c._id, label: c.name, sections: c.sections ?? [] }))),
      )
      .catch(() => setOptions([]));
  }, []);

  return options;
}

/**
 * Fetch the record behind a node.
 *
 * The chart deliberately carries labels and counts rather than records, so
 * opening an edit form is a read. It is one request against an endpoint the
 * caller already has permission for, and it keeps the tree small.
 */
function useNodeRecord(node, kind) {
  const [record, setRecord] = useState(null);
  const [failed, setFailed] = useState(false);

  const publicId = idFromKey(node, kind);

  useEffect(() => {
    let live = true;
    const api = SOURCE[kind];

    if (!api || !publicId) {
      setRecord(null);
      return undefined;
    }

    api
      .get(publicId)
      .then((data) => live && setRecord(data))
      .catch(() => live && setFailed(true));

    return () => {
      live = false;
    };
  }, [kind, publicId]);

  return { record, failed };
}

/**
 * Pull a public id out of a node key.
 *
 * Keys are built server-side and come in a few shapes — `BUS:BUS-7F3K9Q`,
 * `CLASSES:CLS-2M4P`, the three-segment `CLASS:<teacher>:<class>`. The last
 * segment is the record this node is about in every one of them, which is why
 * reading it is safe here and is not safe as a way of addressing the server
 * (`ref` exists for that).
 */
function idFromKey(node, kind) {
  if (!node?.key) return null;
  if (node.ref?.id && kind === node.kind) return node.ref.id;

  const parts = node.key.split(':');
  const last = parts[parts.length - 1];
  return parts.length > 1 && last !== 'none' ? last : null;
}

/**
 * The node an action is really about.
 *
 * Several actions are raised on a node that is not the record being edited:
 * "change the crew" sits on the driver because that is where the chart says
 * there is no driver, and "move to another bus" sits on the transport node
 * below a child. The thing to open is the nearest node of the wanted kind,
 * which is this node or something above it.
 */
const ownerOf = (node, ancestors, kind) =>
  node?.kind === kind ? node : (ancestors ?? []).find((a) => a.kind === kind) ?? null;

/**
 * The class and section a node belongs to.
 *
 * A section is a subdocument, so it has no record of its own to fetch — it is
 * addressed by the class that owns it plus its own `_id`, and the server builds
 * both of those into the key. Reading them back is safe here and is not safe as
 * a way of addressing the server, which is what `ref` exists for.
 */
const sectionRefFrom = (node, ancestors) => {
  const owner = [node, ...(ancestors ?? [])].find((n) =>
    /^(SECTION|SECTIONTEACHER|SECTIONSTUDENTS):/.test(n?.key ?? ''),
  );
  if (!owner) return null;

  const [, classPublicId, sectionId] = owner.key.split(':');
  return classPublicId && sectionId ? { classPublicId, sectionId } : null;
};

/**
 * Hold a drawer open on a spinner until the class — and the section inside it —
 * have been fetched.
 */
function WithSection({ node, ancestors, onClose, children }) {
  const ref = sectionRefFrom(node, ancestors);
  const [klass, setKlass] = useState(null);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    let live = true;
    if (!ref?.classPublicId) return undefined;

    classesApi
      .get(ref.classPublicId)
      .then((data) => live && setKlass(data))
      .catch(() => live && setFailed(true));

    return () => {
      live = false;
    };
  }, [ref?.classPublicId]);

  if (!ref || failed) {
    onClose?.();
    return null;
  }
  if (!klass) return <LoadingState label="Opening…" className="py-16" />;

  const section = (klass.sections ?? []).find((s) => String(s._id) === String(ref.sectionId));
  if (!section) {
    onClose?.();
    return null;
  }

  return children(klass, section);
}

export function OrgChartDrawers({ action, node, ancestors, onClose, onSaved }) {
  const close = { onClose, onSaved };
  const bus = ownerOf(node, ancestors, 'BUS');
  const student = ownerOf(node, ancestors, 'STUDENT');
  const inSection = Boolean(sectionRefFrom(node, ancestors));

  switch (action) {
    /* ---------------------------------------------------------------- create */

    case ACTION.ADD_CONTRACTOR:
      return <ContractorFormModal contractor={null} {...close} />;

    case ACTION.ADD_BUS:
      return <AddBus node={node} {...close} />;

    case ACTION.ADD_ROUTE:
      return <RouteFormModal route={null} {...close} />;

    case ACTION.ADD_CLASS:
      return <ClassFormModal record={null} {...close} />;

    case ACTION.ADD_STUDENT:
      // A student added from inside a section starts in that section, not just
      // that class — which is the whole reason to add them from there.
      return inSection ? (
        <WithSection node={node} ancestors={ancestors} onClose={onClose}>
          {(klass, section) => (
            <AddStudent node={node} klass={klass} section={section} {...close} />
          )}
        </WithSection>
      ) : (
        <AddStudent node={node} {...close} />
      );

    case ACTION.ASSIGN_CLASS_TEACHER:
      return (
        <WithSection node={node} ancestors={ancestors} onClose={onClose}>
          {(klass, section) => (
            <AssignClassTeacherDrawer
              klass={klass}
              section={section}
              current={section.classTeacherId ? { _id: section.classTeacherId } : null}
              {...close}
            />
          )}
        </WithSection>
      );

    /*
     * A section has no record of its own, so adding one is editing the class
     * that holds them — the same form, opened from where somebody wanted it.
     */
    case ACTION.ADD_SECTION:
      return <WithRecord node={ownerOf(node, ancestors, 'CLASS')} kind="CLASS" {...close}>
        {(record) => <ClassFormModal record={record} {...close} />}
      </WithRecord>;

    case ACTION.ADD_STOP:
      return <AddStop node={node} {...close} />;

    /*
     * The staff directories. Opened from a contractor they are stamped with it
     * server-side — a contractor may only create their own crew — so nothing
     * needs to travel with the form.
     */
    case ACTION.ADD_TEACHER:
      return <StaffFormModal kind="teachers" api={teachersApi} record={null} title="teacher" {...close} />;

    case ACTION.ADD_DRIVER:
      return <StaffFormModal kind="drivers" api={driversApi} record={null} title="driver" {...close} />;

    case ACTION.ADD_CARETAKER:
      return <StaffFormModal kind="caretakers" api={caretakersApi} record={null} title="caretaker" {...close} />;

    /*
     * An account, not a person: this mints a login with a temporary password
     * that somebody has to be given, which is why it is its own form and not a
     * field on a staff record.
     */
    case ACTION.ADD_ADMIN:
      return (
        <AccountFormModal
          account={null}
          lockedRole={ROLES.SCHOOL_ADMIN}
          onClose={onClose}
          onSaved={onSaved}
          onCreated={onSaved}
        />
      );

    /* ----------------------------------------------------------------- edit */

    case ACTION.EDIT:
      return <EditNode node={node} ancestors={ancestors} {...close} />;

    /* --------------------------------------------------------------- assign */

    case ACTION.ASSIGN_CREW:
      return <WithRecord node={bus} kind="BUS" {...close}>
        {(record) => <AssignCrewDrawer bus={record} {...close} />}
      </WithRecord>;

    case ACTION.MANAGE_DEVICES:
      return <WithRecord node={bus} kind="BUS" {...close}>
        {(record) => <BusDevicesDrawer bus={record} onClose={onClose} />}
      </WithRecord>;

    case ACTION.ASSIGN_TRANSPORT:
      return <WithRecord node={student} kind="STUDENT" {...close}>
        {(record) => <AssignTransportModal student={record} {...close} />}
      </WithRecord>;

    case ACTION.TRANSPORT_HISTORY:
      return <WithRecord node={student} kind="STUDENT" {...close}>
        {(record) => <TransportHistoryModal student={record} onClose={onClose} />}
      </WithRecord>;

    case ACTION.LINK_PARENT:
      return <WithRecord node={student} kind="STUDENT" {...close}>
        {(record) => <LinkParentDrawer student={record} {...close} />}
      </WithRecord>;

    case ACTION.ASSIGN_CLASSES:
      return <WithRecord node={node} kind="TEACHER" {...close}>
        {(teacher) => <TeacherClassesModal teacher={teacher} {...close} />}
      </WithRecord>;

    default:
      return null;
  }
}

/**
 * Hold the drawer open on a spinner until the record arrives.
 *
 * Rendering the form with a half-built record and letting it fill in later
 * would reset whatever the person had already typed, because the forms take
 * their defaults once.
 */
function WithRecord({ node, kind, onClose, children }) {
  const { record, failed } = useNodeRecord(node, kind);

  // Nothing of that kind on the branch. Should not happen — the action would
  // not have been offered — but closing beats hanging on a spinner.
  if (!node || failed) {
    onClose?.();
    return null;
  }
  if (!record) return <LoadingState label="Opening…" className="py-16" />;

  return children(record);
}

/* -------------------------------------------------------------------------- */
/* The ones that inherit something from the node they were opened on          */
/* -------------------------------------------------------------------------- */

/**
 * A bus added from a contractor belongs to that contractor; one added from the
 * school-owned branch belongs to nobody. Both are pre-filled, because choosing
 * the firm again when you opened the form from inside it is the kind of
 * re-typing this screen exists to remove.
 */
function AddBus({ node, onClose, onSaved }) {
  const contractorId = node?.kind === 'CONTRACTOR' ? idFromKey(node, 'CONTRACTOR') : null;

  return (
    <BusFormModal
      bus={
        contractorId
          ? { ownershipType: 'CONTRACTOR', contractorId }
          : node?.kind === 'OWN_FLEET'
            ? { ownershipType: 'SCHOOL' }
            : null
      }
      onClose={onClose}
      onSaved={onSaved}
    />
  );
}

/** A student added from a class starts in that class. */
/**
 * A student added from inside a section starts in that section.
 *
 * The class has to be fetched rather than read off the node: the chart
 * addresses records by `publicId` and the form's options are keyed by `_id`,
 * so the two cannot be matched without asking. Opened from a section, both
 * arrive as props and there is nothing to fetch.
 */
function AddStudent({ node, klass, section, onClose, onSaved }) {
  const options = useClassOptions();

  const fromClass = !klass && (node?.kind === 'CLASS' || node?.key?.startsWith('CLASSSTUDENTS:'));
  const { record } = useNodeRecord(fromClass ? node : null, 'CLASS');

  /*
   * Nothing is rendered until the class list has landed. React Hook Form reads
   * `defaultValues` once, and a `<select>` cannot hold a value that is not
   * among its options — so a form built before the list arrives quietly resets
   * the class to the placeholder, and a student added from inside a section
   * arrives in neither the class nor the section the node named.
   */
  if (options === null || (fromClass && !record)) {
    return <LoadingState label="Opening…" className="py-16" />;
  }

  const owner = klass ?? record;

  return (
    <StudentFormModal
      student={
        owner
          ? { classId: owner._id, ...(section ? { sectionId: String(section._id) } : {}) }
          : null
      }
      classOptions={options}
      onClose={onClose}
      onSaved={onSaved}
    />
  );
}

/** A stop belongs to the route it was added from; there is no other way in. */
function AddStop({ node, onClose, onSaved }) {
  const { record } = useNodeRecord(node, 'ROUTE');

  if (!record) return <LoadingState label="Opening…" className="py-16" />;

  return (
    <StopFormModal
      routeId={record._id}
      nextSequence={(record.stops?.length ?? 0) + 1}
      onClose={onClose}
      onSaved={onSaved}
    />
  );
}

/** Edit means something different on each kind, so it dispatches on it. */
function EditNode({ node, ancestors, onClose, onSaved }) {
  const close = { onClose, onSaved };

  switch (node?.kind) {
    case 'CONTRACTOR':
      return <WithRecord node={node} kind="CONTRACTOR" {...close}>
        {(contractor) => <ContractorFormModal contractor={contractor} {...close} />}
      </WithRecord>;
    case 'BUS':
      return <WithRecord node={node} kind="BUS" {...close}>
        {(bus) => <BusFormModal bus={bus} {...close} />}
      </WithRecord>;
    case 'ROUTE':
      return <WithRecord node={node} kind="ROUTE" {...close}>
        {(route) => <RouteFormModal route={route} {...close} />}
      </WithRecord>;
    case 'CLASS':
      return <WithRecord node={node} kind="CLASS" {...close}>
        {(record) => <ClassFormModal record={record} {...close} />}
      </WithRecord>;
    case 'SECTION':
      // Sections are named on their class, so this is the class's form.
      return <WithSection node={node} ancestors={ancestors} onClose={onClose}>
        {(klass) => <ClassFormModal record={klass} {...close} />}
      </WithSection>;
    case 'STUDENT':
      return <EditStudent node={node} {...close} />;
    default:
      return null;
  }
}

function EditStudent({ node, onClose, onSaved }) {
  const { record } = useNodeRecord(node, 'STUDENT');
  const options = useClassOptions();

  if (!record || options === null) return <LoadingState label="Opening…" className="py-16" />;

  return (
    <StudentFormModal
      student={record}
      classOptions={options}
      onClose={onClose}
      onSaved={onSaved}
    />
  );
}

export default OrgChartDrawers;
