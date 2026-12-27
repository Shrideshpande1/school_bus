/**
 * Layer one: answering without the model.
 *
 * This is the part of the assistant that matters most, and it is the part with
 * no AI in it at all.
 *
 * The reasoning is arithmetic. Google's free tier for the flash models is
 * somewhere around 250 calls a day and set per project; some projects see far
 * less. A tool-calling assistant spends two of those per question — one to
 * choose the tool, one to narrate the result. That is roughly 125 questions a
 * day for an entire platform, which one busy office exhausts before lunch.
 *
 * But an office does not ask 125 *different* questions. It asks the same dozen
 * about different buses. Those have a grammar, and a grammar can be matched in
 * five milliseconds for nothing. So the model is kept for the questions that
 * genuinely need language, and everything below answers itself.
 *
 * A shape that matches produces a tool call with its arguments already filled
 * and a template to render the result. Nothing here reads the database; it
 * reads the *sentence*. The data still comes from `tools.js`, under the
 * caller's own `ctx`, which is what keeps the tenant boundary in one place.
 */

/* -------------------------------------------------------------------------- */
/* Normalising                                                                */
/* -------------------------------------------------------------------------- */

/**
 * Fold a question to something matchable.
 *
 * Curly quotes become straight ones because a phone keyboard produces them and
 * a regex written with `'` would then miss "driver's". Punctuation at the end
 * goes, and runs of whitespace collapse.
 */
export const normalise = (q) =>
  String(q ?? '')
    .toLowerCase()
    .replace(/[\u2018\u2019\u201b]/g, "'")
    .replace(/[\u201c\u201d]/g, '"')
    .replace(/\s+/g, ' ')
    /*
     * Trim before stripping the punctuation, not after. `$` does not match
     * before a trailing space, so "who drives bus 7? " kept its question mark
     * and normalised to something no shape was written against.
     */
    .trim()
    .replace(/[?!.]+$/, '')
    .trim();

/* -------------------------------------------------------------------------- */
/* Entity extraction                                                          */
/* -------------------------------------------------------------------------- */

/**
 * Pull a bus out of a question.
 *
 * Four spellings, because people use all four: a public id (`BUS-7F3K9Q`), a
 * fleet number as the office writes it (`VAN-009`), an Indian registration
 * (`KA01AB1234`, with or without spaces), and the bare "bus 7" that is by far
 * the most common and matches none of the others.
 *
 * Order matters: the specific patterns run first, so "bus BUS-7F3K9Q" does not
 * come back as the fleet number "7F3K9Q".
 */
export function extractBus(text) {
  const raw = String(text ?? '');

  const publicId = raw.match(/\bBUS-[A-Z0-9]{4,}\b/i);
  if (publicId) return publicId[0].toUpperCase();

  const registration = raw.match(/\b([A-Z]{2}\s?\d{1,2}\s?[A-Z]{1,3}\s?\d{3,4})\b/i);
  if (registration) return registration[1].replace(/\s+/g, '').toUpperCase();

  const fleet = raw.match(/\b([A-Z]{2,5}-\d{1,4})\b/i);
  if (fleet) return fleet[1].toUpperCase();

  /*
   * `\b` after the noun, not before the number.
   *
   * Without it `bus` matches inside `buses` and the "number" captured is the
   * `es` that follows — so "where are the buses" came back asking about a bus
   * called ES. A boundary on the noun makes the plural a non-match, which is
   * what it should be: "the buses" is the fleet, not a vehicle.
   */
  const spoken = raw.match(
    /\b(?:bus|vehicle|van)(?:\s+(?:no|number))?\b\s*#?\s*([a-z0-9][a-z0-9-]{0,9})\b/i,
  );
  if (spoken && !/^(is|was|has|have|the|a|an|on|in|no|number|at|to|now|today)$/i.test(spoken[1])) {
    return spoken[1].toUpperCase();
  }

  return null;
}

/** A route name after "route" or "on the". */
export function extractRoute(text) {
  const m = String(text ?? '').match(/\broute\s+(?:called\s+)?["']?([a-z0-9 .'-]{2,40}?)["']?(?:\s*$|[,?])/i);
  return m ? m[1].trim() : null;
}

/** A trip public id. */
export function extractTrip(text) {
  const m = String(text ?? '').match(/\bTRP-[A-Z0-9]{4,}\b/i);
  return m ? m[0].toUpperCase() : null;
}

/**
 * Pull a person or student out of a question.
 *
 * Takes what follows the phrase that introduced them and stops at a word that
 * cannot be part of a name. This is deliberately conservative: a wrong name is
 * a lookup that fails and falls through to the planner, which is recoverable.
 * A *greedy* name match swallows the rest of the sentence and fails silently.
 */
const NAME_STOPWORDS = new Set([
  'is', 'on', 'in', 'at', 'the', 'a', 'an', 'to', 'for', 'of', 'and', 'or',
  'today', 'tomorrow', 'now', 'bus', 'buses', 'route', 'trip', 'please',
  'number', 'phone', 'contact', 'details', 'detail', 'travelling', 'traveling',
]);

export function extractName(text, afterPattern) {
  const m = String(text ?? '').match(afterPattern);
  if (!m?.[1]) return null;

  const words = m[1]
    .trim()
    .split(/\s+/)
    .filter(Boolean);

  const kept = [];
  for (const w of words) {
    const bare = w.replace(/[^a-z0-9'-]/gi, '');
    if (!bare) break;
    if (NAME_STOPWORDS.has(bare.toLowerCase())) break;
    kept.push(bare);
    if (kept.length === 4) break;
  }

  return kept.length ? kept.join(' ') : null;
}

/* -------------------------------------------------------------------------- */
/* The shapes                                                                 */
/* -------------------------------------------------------------------------- */

/**
 * Each shape:
 *   id        for the audit record, so "what do people actually ask" is answerable
 *   match     (normalised, original) -> args object, or null
 *   tool      the catalogue entry it calls
 *   template  the composer's key for rendering the result
 *
 * Ordered most specific first. The first match wins, and nothing falls through
 * to a second shape — ambiguity here would mean the same question answering
 * differently depending on an ordering nobody can see.
 */
export const SHAPES = Object.freeze([
  {
    id: 'WHO_DRIVES',
    tool: 'get_bus',
    template: 'bus_crew',
    match: (q, raw) => {
      if (!/\b(who\s+(is\s+)?(the\s+)?driv(es|er|ing)|driver\s+(of|for|on)|which\s+driver|who\s+is\s+driving)\b/.test(q)) {
        return null;
      }
      const bus = extractBus(raw);
      return bus ? { bus } : null;
    },
  },

  {
    id: 'WHO_IS_CARETAKER',
    tool: 'get_bus',
    template: 'bus_crew',
    match: (q, raw) => {
      if (!/\b(caretaker|attendant|helper|ayah|conductor)\b/.test(q)) return null;
      if (!/\b(who|which|on|of|for)\b/.test(q)) return null;
      const bus = extractBus(raw);
      return bus ? { bus } : null;
    },
  },

  {
    id: 'CONTACT_OF',
    tool: 'crew_contact',
    template: 'crew_contact',
    match: (q, raw) => {
      if (!/\b(phone|number|mobile|contact|email|reach|call)\b/.test(q)) return null;

      const person = extractName(
        raw,
        /\b(?:of|for|number for|contact(?:\s+details)?\s+(?:of|for))\s+([A-Za-z][A-Za-z '.-]{1,60})/i,
      );
      if (!person) return null;

      const role = /\bcaretaker|attendant|helper\b/.test(q)
        ? 'CARETAKER'
        : /\bdriver\b/.test(q)
          ? 'DRIVER'
          : undefined;

      return { person, ...(role ? { role } : {}) };
    },
  },

  {
    id: 'BUS_OF_STUDENT',
    tool: 'get_student',
    template: 'student_transport',
    match: (q, raw) => {
      const asksTransport =
        /\b(which|what)\s+bus\b/.test(q) ||
        /\bbus\s+(is|does|for)\b/.test(q) ||
        /\b(travels?|goes|commutes?)\s+(on|by|in)\b/.test(q);
      if (!asksTransport) return null;

      const student = extractName(
        raw,
        /\b(?:is|does|for|of)\s+([A-Z][A-Za-z '.-]{1,60})/,
      );
      return student ? { student } : null;
    },
  },

  {
    id: 'STUDENTS_ON_BUS',
    tool: 'students_on_bus',
    template: 'students_on_bus',
    match: (q, raw) => {
      if (!/\b(who|which students?|what students?|how many (students?|children|kids)|list (the )?(students?|children))\b/.test(q)) {
        return null;
      }
      if (!/\b(on|in|assigned to|travell?ing on|riding)\b/.test(q)) return null;
      if (/\bdriv/.test(q)) return null; // "who is driving" belongs to WHO_DRIVES

      const bus = extractBus(raw);
      if (!bus) return null;

      const tripType = /\bmorning\b/.test(q)
        ? 'MORNING'
        : /\bafternoon|evening|return\b/.test(q)
          ? 'AFTERNOON'
          : undefined;

      return { bus, ...(tripType ? { tripType } : {}) };
    },
  },

  {
    id: 'WHERE_IS_BUS',
    tool: 'where_is_bus',
    template: 'where_is_bus',
    match: (q, raw) => {
      if (!/\b(where|location|position|located|track)\b/.test(q)) return null;
      const bus = extractBus(raw);
      if (bus) return { bus };
      // "where are the buses" — the whole fleet is a legitimate question.
      return /\b(buses|fleet|all the buses|every bus)\b/.test(q) ? {} : null;
    },
  },

  {
    id: 'BUS_CAPACITY',
    tool: 'bus_capacity',
    template: 'bus_capacity',
    match: (q, raw) => {
      if (!/\b(how full|capacity|seats?|free seats?|spare seats?)\b/.test(q)) return null;
      const bus = extractBus(raw);
      return bus ? { bus } : null;
    },
  },

  {
    id: 'BUS_DETAIL',
    tool: 'get_bus',
    template: 'bus_detail',
    match: (q, raw) => {
      if (!/\b(tell me about|details? (of|for|on)|show me|about)\b/.test(q)) return null;
      const bus = extractBus(raw);
      return bus ? { bus } : null;
    },
  },

  {
    id: 'ROUTE_OF_BUS',
    tool: 'get_bus',
    template: 'bus_route',
    match: (q, raw) => {
      if (!/\broute\b/.test(q)) return null;
      if (!/\b(which|what|whose)\b/.test(q)) return null;
      const bus = extractBus(raw);
      return bus ? { bus } : null;
    },
  },

  {
    id: 'STOPS_OF_ROUTE',
    tool: 'get_route',
    template: 'route_stops',
    match: (q, raw) => {
      if (!/\b(stops?|stations?)\b/.test(q)) return null;
      const route = extractRoute(raw);
      return route ? { route } : null;
    },
  },

  {
    id: 'TRIP_DETAIL',
    tool: 'get_trip',
    template: 'trip_detail',
    match: (q, raw) => {
      const trip = extractTrip(raw);
      return trip ? { trip } : null;
    },
  },

  {
    id: 'TRIPS_TODAY',
    tool: 'trips_today',
    template: 'trips_today',
    match: (q) => {
      if (!/\b(trips?|runs?|services?)\b/.test(q)) return null;
      if (!/\b(today|now|running|current|what('s| is)|list|show|how many)\b/.test(q)) return null;

      const status = /\brunning|in progress|on the road|out\b/.test(q)
        ? 'IN_PROGRESS'
        : /\bfinished|completed|done\b/.test(q)
          ? 'COMPLETED'
          : /\bcancelled|canceled\b/.test(q)
            ? 'CANCELLED'
            : undefined;

      const tripType = /\bmorning\b/.test(q)
        ? 'MORNING'
        : /\bafternoon|evening\b/.test(q)
          ? 'AFTERNOON'
          : undefined;

      return { ...(status ? { status } : {}), ...(tripType ? { tripType } : {}) };
    },
  },

  {
    id: 'OPEN_SAFETY',
    tool: 'open_safety',
    template: 'open_safety',
    match: (q) =>
      /\b(incidents?|emergenc(y|ies)|breakdowns?|deviations?|safety|anything wrong|any problems?)\b/.test(q)
        ? {}
        : null,
  },

  {
    id: 'OPERATIONS_TODAY',
    tool: 'operations_today',
    template: 'operations_today',
    match: (q) =>
      /\b(how is today|how's today|today'?s? summary|overview|dashboard|how are things|status (of )?today|what'?s happening)\b/.test(q)
        ? {}
        : null,
  },

  {
    id: 'LIST_BUSES',
    tool: 'list_buses',
    template: 'list_buses',
    match: (q) => {
      if (!/\b(buses|fleet|vehicles)\b/.test(q)) return null;
      if (!/\b(how many|list|show|all|what)\b/.test(q)) return null;

      const status = /\bmaintenance|workshop|off the road\b/.test(q)
        ? 'MAINTENANCE'
        : /\bactive|running|in service\b/.test(q)
          ? 'ACTIVE'
          : undefined;

      return status ? { status } : {};
    },
  },

  {
    id: 'LIST_CLASSES',
    tool: 'list_classes',
    template: 'list_classes',
    match: (q) =>
      /\b(classes|sections|grades)\b/.test(q) && /\b(list|show|how many|what|all)\b/.test(q)
        ? {}
        : null,
  },

  {
    id: 'LIST_CONTRACTORS',
    tool: 'list_contractors',
    template: 'list_contractors',
    match: (q) =>
      /\b(contractors?|operators?|transport firms?|vendors?)\b/.test(q) ? {} : null,
  },

  {
    id: 'BILLING',
    tool: 'billing_status',
    template: 'billing',
    match: (q) =>
      /\b(subscription|package|plan|billing|invoice|licence|license|expir)\b/.test(q) ? {} : null,
  },

  {
    id: 'ATTENDANCE',
    tool: 'attendance_report',
    template: 'attendance',
    match: (q) =>
      /\b(attendance|absent|absences|boarded|boarding figures?|who did not board)\b/.test(q)
        ? {}
        : null,
  },

  {
    id: 'PUNCTUALITY',
    tool: 'punctuality_report',
    template: 'punctuality',
    match: (q) => (/\b(punctual|on time|late|delays?|lateness)\b/.test(q) ? {} : null),
  },

  {
    id: 'UTILISATION',
    tool: 'utilisation_report',
    template: 'utilisation',
    match: (q) =>
      /\b(utilisation|utilization|how full|occupancy|empty seats)\b/.test(q) ? {} : null,
  },

  {
    id: 'STUDENT_DETAIL',
    tool: 'get_student',
    template: 'student_transport',
    match: (q, raw) => {
      const student = extractName(
        raw,
        /\b(?:about|details? (?:of|for)|show me|tell me about|find)\s+([A-Z][A-Za-z '.-]{1,60})/,
      );
      return student ? { student } : null;
    },
  },
]);

/* -------------------------------------------------------------------------- */
/* Matching                                                                   */
/* -------------------------------------------------------------------------- */

/**
 * Match a question to a shape the caller is allowed to use.
 *
 * The permission check belongs here and not only in the executor: a resolver
 * that matched a shape the caller cannot run would produce a 403 where the
 * honest answer is "I did not understand that" — and the difference between
 * those two is a disclosure. "You may not ask that" tells a contractor that a
 * question about another firm's buses is a question the system recognises.
 *
 * @returns {{shape: object, tool: string, args: object} | null}
 */
export function resolve(question, allowedTools) {
  const raw = String(question ?? '');
  const q = normalise(raw);
  if (!q) return null;

  const allowed = new Set(allowedTools ?? []);

  for (const shape of SHAPES) {
    if (!allowed.has(shape.tool)) continue;
    const args = shape.match(q, raw);
    if (args) return { shape, tool: shape.tool, args, intent: shape.id };
  }

  return null;
}

/**
 * Questions worth offering before anything is typed.
 *
 * Only the ones the caller can actually have answered — an empty box that
 * suggests a report to somebody without `reports.view` teaches them the
 * product is broken.
 */
export function suggestionsFor(allowedTools) {
  const allowed = new Set(allowedTools ?? []);
  const all = [
    ['trips_today', 'What is running right now?'],
    ['operations_today', 'How is today going?'],
    ['open_safety', 'Any open incidents?'],
    ['get_bus', 'Who drives bus 7?'],
    ['where_is_bus', 'Where are the buses?'],
    ['list_buses', 'How many buses are in maintenance?'],
    ['punctuality_report', 'How late were we this week?'],
    ['attendance_report', 'Who was absent today?'],
  ];
  return all.filter(([tool]) => allowed.has(tool)).map(([, text]) => text).slice(0, 6);
}

export default { resolve, normalise, SHAPES, suggestionsFor };
