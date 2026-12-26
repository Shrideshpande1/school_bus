import {
  buses as busesApi,
  classes as classesApi,
  contractors as contractorsApi,
  routes as routesApi,
} from '../../api/resources.js';
import { PERMISSIONS as P } from '../../constants/permissions.js';

/**
 * What narrows each kind of thing, and where the choices come from.
 *
 * Searching by name only helps when you know the name. The commoner question
 * is positional — "the children in 7-B", "that firm's drivers", "the stops on
 * the north route" — and the answer is a list to pick from rather than a term
 * to guess at. So choosing a kind reveals the handful of things that kind is
 * narrowed by, and choosing those lists the records themselves.
 *
 * One table, read by the filter panel, so the dropdowns offered and the query
 * parameters sent cannot drift apart. Each `param` is a real parameter on
 * `GET /org-chart/search`, validated there as the kind of identifier it is —
 * a caller cannot invent a field to filter by.
 *
 * A kind with no entry here simply has none: a school has a few contractors
 * and a few classes, and a dropdown to narrow a list of four is furniture.
 */

const options = (load, map) => () => load().then(({ data }) => data.map(map));

const classChoices = options(
  () => classesApi.list({ limit: 100 }),
  (c) => ({ value: c.publicId, label: `Class ${c.name}`, sections: c.sections ?? [] }),
);

const contractorChoices = options(
  () => contractorsApi.list({ limit: 100, isActive: 'true' }),
  (c) => ({ value: c.publicId, label: c.name }),
);

const routeChoices = options(
  () => routesApi.list({ limit: 100, isActive: 'true' }),
  (r) => ({ value: r.publicId, label: r.name }),
);

const busChoices = options(
  () => busesApi.list({ limit: 100 }),
  (b) => ({ value: b.publicId, label: b.fleetNumber }),
);

/** Sections live inside the class above them, so they are read, not fetched. */
const sectionsOf = (chosen, loaded) =>
  (loaded.classId ?? []).find((c) => c.value === chosen.classId)?.sections?.map((s) => ({
    value: String(s._id),
    label: `Section ${s.name}`,
  })) ?? [];

export const KIND_FILTERS = Object.freeze({
  STUDENT: [
    { param: 'classId', label: 'Class', placeholder: 'Any class', load: classChoices, permission: P.CLASS_VIEW },
    {
      param: 'sectionId',
      label: 'Section',
      placeholder: 'Any section',
      // Meaningless until a class is chosen, and cleared when it changes.
      dependsOn: 'classId',
      derive: sectionsOf,
      permission: P.CLASS_VIEW,
    },
  ],

  /*
   * A parent is tied to a class only through their children, so this is "the
   * families of 7-B" — the one question that makes a parent positional at all.
   */
  PARENT: [
    { param: 'classId', label: 'Child in class', placeholder: 'Any class', load: classChoices, permission: P.CLASS_VIEW },
  ],

  // Not "which class are they in" but "which class do they take".
  TEACHER: [
    { param: 'classId', label: 'Takes class', placeholder: 'Any class', load: classChoices, permission: P.CLASS_VIEW },
  ],

  BUS: [
    { param: 'contractorId', label: 'Contractor', placeholder: 'Any firm', load: contractorChoices, permission: P.CONTRACTOR_VIEW },
  ],
  DRIVER: [
    { param: 'contractorId', label: 'Employed by', placeholder: 'Any firm', load: contractorChoices, permission: P.CONTRACTOR_VIEW },
  ],
  CARETAKER: [
    { param: 'contractorId', label: 'Employed by', placeholder: 'Any firm', load: contractorChoices, permission: P.CONTRACTOR_VIEW },
  ],

  STOP: [
    { param: 'routeId', label: 'On route', placeholder: 'Any route', load: routeChoices, permission: P.ROUTE_VIEW },
  ],
  DEVICE: [
    { param: 'busId', label: 'On bus', placeholder: 'Any bus', load: busChoices, permission: P.BUS_VIEW },
  ],
});

/** The filters for a kind that this person may actually use. */
export const filtersFor = (kind, can) =>
  (KIND_FILTERS[kind] ?? []).filter((f) => can(f.permission));

/** Every parameter any filter can set, so clearing one clears all of them. */
export const FILTER_PARAMS = Object.freeze([
  ...new Set(Object.values(KIND_FILTERS).flat().map((f) => f.param)),
]);

export default KIND_FILTERS;
