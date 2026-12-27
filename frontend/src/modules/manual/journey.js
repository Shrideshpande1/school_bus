/**
 * The setup journey — the manual's first question, as something you walk
 * rather than read.
 *
 * The ordinary flowcharts in `manualContent.js` answer "what happens". This
 * answers "what do I do next, and what will go wrong if I do not", which is a
 * different question and needs a different shape: eight stages across the top,
 * and the one you press opens its own line of steps beneath it.
 *
 * Every stage carries four things, and all four are the point:
 *
 *   `steps`   the clicks, in order, with nothing assumed.
 *   `rules`   what is compulsory, and the "what if" cases people actually hit.
 *   `skip`    what breaks if this stage is left undone. Named, because the
 *             failures in this product are silent — a trip with no crew looks
 *             perfectly normal on the board and is invisible on the bus.
 *   `done`    how to tell, on screen, that the stage is finished. Without it a
 *             reader has no way to know whether to move on.
 *
 * Content only. `SetupJourney.jsx` draws it, `manual.test.jsx` checks that
 * every screen it names is still a screen.
 */

export const JOURNEY = {
  lead: 'Press any stage to open it. Each one shows the clicks in order, what is compulsory, what to do in the awkward cases, and how to tell it is finished before you move on.',

  stages: [
    /* 1 ------------------------------------------------------------- */
    {
      id: 'campus',
      short: 'Campus',
      title: 'Put the campus on the map',
      icon: 'school',
      required: true,
      where: { to: '/settings', label: 'Open Settings' },
      why: 'Every run ends at the school and every afternoon run starts there. Until the campus has an address and a pin, no route can be finished and no distance between a child’s home and their stop can be worked out.',
      steps: [
        { label: 'Open Settings', detail: 'People → Settings, at the foot of the rail.' },
        { label: 'Find “Campus address”', detail: 'It is in the first card, under the school’s name and time zone.' },
        { label: 'Type the address', detail: 'The address somebody could read out to a driver.' },
        { label: 'Place the pin', detail: 'Drag it to the gate the buses actually use, not the postal centre of the plot.' },
        { label: 'Save', detail: 'The whole settings page saves at once, from the button at the top.' },
      ],
      rules: [
        { kind: 'must', text: 'Both halves are needed — the words and the pin. An address with no point cannot be measured against; a point with no address is a dot nobody can find.' },
        { kind: 'must', text: 'A pin you place by hand always wins over anything the map suggests, now and later.' },
        {
          kind: 'whatif',
          q: 'What if there is no Google Maps key configured?',
          a: 'Nothing is looked up automatically and the product works as before — addresses stay text, and you place the pin yourself.',
        },
        {
          kind: 'whatif',
          q: 'What if the school moves?',
          a: 'Change it here. Routes that already copied it in as their school stop keep the old one until you edit that stop.',
        },
      ],
      skip: 'Routes have nothing to end at, the “Add the school stop” button has nothing to copy, and the readiness panel on Trips stays red at the very top for every vehicle at once.',
      done: 'Trips → “Before the buses go” no longer shows a red line above the fleet.',
    },

    /* 2 ------------------------------------------------------------- */
    {
      id: 'bus',
      short: 'Bus',
      title: 'Add a bus',
      icon: 'bus',
      required: true,
      where: { to: '/buses', label: 'Open Buses' },
      why: 'The bus is what everything else attaches to — a route, a crew, children, and the day’s trips. Nothing below this can be done until one exists.',
      steps: [
        { label: 'Open Buses', detail: 'Fleet → Buses.' },
        { label: 'Press “Add a bus”', detail: 'Top right of the list.' },
        { label: 'Fleet number and registration', detail: 'The fleet number is what everybody calls it — BUS-001, VAN-009.' },
        { label: 'Seating capacity', detail: 'Real seats. This is the number children are counted against later.' },
        { label: 'Choose how it is crewed', detail: 'Driver and caretaker, or driver only. This is the field that matters most.' },
        { label: 'Set the usual route', detail: 'Leave it empty if you have not built one yet, and come back after stage 3.' },
        { label: 'Save', detail: 'The bus now appears on the readiness panel with whatever it still needs.' },
      ],
      rules: [
        { kind: 'must', text: 'How it is crewed must be right. On a driver-and-caretaker bus only the caretaker may mark children on and off; on a driver-only bus the driver does, because nobody else is aboard.' },
        {
          kind: 'whatif',
          q: 'What if one person runs the vehicle alone?',
          a: 'Choose “driver only”. The caretaker field then disappears, and the server refuses a caretaker on that bus even if one is sent.',
        },
        {
          kind: 'whatif',
          q: 'What if I change how it is crewed later?',
          a: 'Trips that already ran keep the rule they ran under. That is what keeps yesterday’s attendance record meaning something.',
        },
        {
          kind: 'whatif',
          q: 'What if the bus belongs to a contractor?',
          a: 'Add the contractor first, then name it on the bus. The firm then sees that bus in its own portal and nothing else.',
          to: '/contractors',
          toLabel: 'Contractors',
        },
      ],
      skip: 'There is nothing to hang a route, a crew, a child or a trip on. Every other stage below has no target.',
      done: 'The bus is listed on Buses, and appears as a line on Trips → “Before the buses go”.',
    },

    /* 3 ------------------------------------------------------------- */
    {
      id: 'route',
      short: 'Route',
      title: 'Build the route and its stops',
      icon: 'map',
      required: true,
      where: { to: '/routes', label: 'Open Routes & stops' },
      why: 'A route is an ordered list of stops ending at the school. Children are attached to stops, not to routes — so the stops have to exist before anybody can be put on the bus.',
      steps: [
        { label: 'Open Routes & stops', detail: 'Fleet → Routes & stops.' },
        { label: 'Add a route', detail: 'Name, code, the area it covers, and the times it runs.' },
        { label: 'Select the route', detail: 'Clicking the row opens its stops beside it.' },
        { label: 'Add each stop in driving order', detail: 'Address and a pin for each, in the order the bus reaches them in the morning.' },
        { label: 'Press “Add the school stop”', detail: 'It copies the campus address and pin straight in. A route may have exactly one.' },
        { label: 'Go back to the bus', detail: 'Set this route as the one it usually runs.', to: '/buses', toLabel: 'Buses' },
      ],
      rules: [
        { kind: 'must', text: 'The order of the stops is the order the bus drives in the morning. The afternoon is the same list in reverse, so you only build it once.' },
        { kind: 'must', text: 'Exactly one school stop, and the route must have it. Without it the afternoon run has nowhere to start.' },
        {
          kind: 'whatif',
          q: 'What if I add a stop in the wrong place?',
          a: 'Use the up and down arrows on the stop. Children are attached to the stop itself, not to its position, so moving it is safe.',
        },
        {
          kind: 'whatif',
          q: 'What if two buses share a stop?',
          a: 'Build the stop on each route. A stop belongs to one route, and two buses calling at the same corner are two stops.',
        },
        {
          kind: 'whatif',
          q: 'What if I press “Add the school stop” twice?',
          a: 'Nothing happens. The second one is refused.',
        },
      ],
      skip: 'The bus has no route, so no trip can be created for it, and there are no stops for a child to be picked up or dropped at.',
      done: 'The route lists its stops in order, the last one is the school, and the bus names this route as its usual one.',
    },

    /* 4 ------------------------------------------------------------- */
    {
      id: 'crew',
      short: 'People',
      title: 'Add the people, and give them a login',
      icon: 'user',
      required: true,
      where: { to: '/people', label: 'Open Staff & parents' },
      why: 'This is the stage people miss, and the symptom is always the same: the trip looks right in the office and the driver’s phone shows an empty day. A staff record and a sign-in account are two separate things, and both are needed.',
      steps: [
        { label: 'Open Staff & parents', detail: 'People → Staff & parents, then the Drivers tab.' },
        { label: 'Press “Add driver”', detail: 'Caretakers are the same form on the next tab.' },
        { label: 'Name and phone', detail: 'The phone is what the office rings when a bus stops reporting.' },
        { label: 'Say who employs them', detail: 'The school, or a contractor. If a contractor, name which one.' },
        { label: 'Fill in the dates', detail: 'Licence number and expiry, police verification, medical. For a caretaker: verification, training, first aid.' },
        { label: 'Save', detail: 'The staff record now exists. They still cannot sign in.' },
        { label: 'Press “Create a login” on their row', detail: 'This is the step that links the account to the staff record.' },
        { label: 'Hand over the temporary password', detail: 'Shown once. They change it the first time they sign in.' },
      ],
      rules: [
        { kind: 'must', text: 'Create the login from the person’s own row. That is what links the account to the staff record, and that link is the only thing that makes a trip reach them.' },
        { kind: 'must', text: 'A bus with a caretaker needs both people. A trip on it cannot be created with only a driver.' },
        {
          kind: 'whatif',
          q: 'What if this person never opens the app?',
          a: 'Leave them as a staff record with no login. That is normal and supported — a roster is not a list of users.',
        },
        {
          kind: 'whatif',
          q: 'What if the temporary password is lost?',
          a: 'Create a new login from the same row. The old one cannot be read back by anybody, including you.',
        },
        {
          kind: 'whatif',
          q: 'What if a licence has expired?',
          a: 'Nothing is blocked. The date is recorded so the office can see it coming; acting on it is the office’s job.',
        },
      ],
      skip: 'Either nobody can sign in, or somebody signs in successfully and sees nothing at all — which is the hardest fault in this product to diagnose from the office.',
      done: 'The person is on the list, and their row no longer offers “Create a login”.',
    },

    /* 5 ------------------------------------------------------------- */
    {
      id: 'crew-on-bus',
      short: 'Crew on bus',
      title: 'Say who usually drives which bus',
      icon: 'link',
      required: true,
      where: { to: '/buses', label: 'Open Buses' },
      why: 'A trip takes its crew from the bus when it is created. Until the bus names a driver, no trip for it can be made at all.',
      steps: [
        { label: 'Open Buses', detail: 'Fleet → Buses.' },
        { label: 'Press the crew action on the row', detail: 'It is beside Edit, not inside the vehicle form — swapping a driver is a weekly job.' },
        { label: 'Choose the usual driver', detail: 'Any of the school’s crew. A contractor’s own people are sorted to the top, and every name says who employs it.' },
        { label: 'Choose the usual caretaker', detail: 'Not offered on a driver-only bus.' },
        { label: 'Save', detail: 'Trips created from now on take this crew.' },
      ],
      rules: [
        { kind: 'must', text: 'A driver is compulsory. A caretaker is compulsory too, unless the bus is driver-only.' },
        {
          kind: 'whatif',
          q: 'What if the driver changes next week?',
          a: 'Change it here. Trips that already ran keep the names they ran with — this never rewrites who took the children yesterday.',
        },
        {
          kind: 'whatif',
          q: 'What if I need a different driver for today only?',
          a: 'Change the crew on that trip instead, from Trips. That is allowed right up until the trip starts.',
          to: '/trips',
          toLabel: 'Trips',
        },
        {
          kind: 'whatif',
          q: 'What if a school driver covers a contractor’s route?',
          a: 'Allowed, and ordinary. The list offers every crew member the school has, with their employer named.',
        },
      ],
      skip: 'Creating a trip for this bus is refused, and it names the person who is missing.',
      done: 'Trips → “Before the buses go” shows this bus with a tick and its crew names beside it.',
    },

    /* 6 ------------------------------------------------------------- */
    {
      id: 'children',
      short: 'Children',
      title: 'Put the children on the bus',
      icon: 'users',
      required: true,
      where: { to: '/students', label: 'Open Students' },
      why: 'Adding a child to the school and putting a child on a bus are two steps, because a school has children who walk. A child with no assignment is on no manifest.',
      steps: [
        { label: 'Open Students', detail: 'People → Students.' },
        { label: 'Add one, or import a spreadsheet', detail: 'Import sits beside Add — the day a school joins, it is the only one worth pressing.' },
        { label: 'Class, section and home address', detail: 'A child with no address of their own takes a copy of their first linked parent’s.' },
        { label: 'Link the parent’s account', detail: 'Without this link the parent sees no bus at all.', to: '/people', toLabel: 'Staff & parents' },
        { label: 'Press “Assign transport” on the row', detail: 'This is the second step, and the one people stop before.' },
        { label: 'Choose the bus and the route', detail: 'The stops of that route load underneath.' },
        { label: 'Choose the pickup stop and the drop stop', detail: 'With an address on file, the nearest stops are offered with the distance to each.' },
        { label: 'Morning, afternoon or both', detail: 'At least one. A child who only rides home is normal.' },
        { label: 'Save', detail: 'The child now appears on that bus’s manifest.' },
      ],
      rules: [
        { kind: 'must', text: 'Both stops are compulsory — the one they are picked up at and the one they are dropped at. They may be different.' },
        { kind: 'must', text: 'At least one of morning or afternoon.' },
        {
          kind: 'whatif',
          q: 'What if the bus is already full?',
          a: 'It is refused and says so, with the option to go ahead anyway. The seat count is real; overriding it is a decision somebody makes, not a default.',
        },
        {
          kind: 'whatif',
          q: 'What if a child changes bus later?',
          a: 'Assign the new one. The old assignment is closed and a new one opened — the transport history keeps both records, and nothing is overwritten.',
        },
        {
          kind: 'whatif',
          q: 'What if a child lives a long way from their stop?',
          a: 'The Students screen names every child sitting more than 800 m from the stop they were given, and separately those with no address to check against.',
        },
      ],
      skip: 'The bus runs with an empty student list. Nothing anywhere says why, because an empty manifest and a bus of walkers look identical.',
      done: 'The child’s row shows a bus and two stops, and the bus’s child count rises on the readiness panel.',
    },

    /* 7 ------------------------------------------------------------- */
    {
      id: 'trips',
      short: 'Trips',
      title: 'Put the day’s trips on the board',
      icon: 'route',
      required: true,
      where: { to: '/trips', label: 'Open Trips' },
      why: 'A trip is one vehicle, one route, one direction, one date. A morning for eight buses is eight trips. Nothing reaches a crew phone until a trip exists.',
      steps: [
        { label: 'Open Trips', detail: 'Operations → Trips.' },
        { label: 'Read “Before the buses go”', detail: 'Start here, not at the button. Clear every red line first.' },
        { label: 'Press “Create trips”', detail: 'A drawer opens with the whole fleet in it.' },
        { label: 'Set the date', detail: 'Today by default.' },
        { label: 'Choose Morning or Afternoon', detail: 'One direction at a time. Run the drawer twice for a whole day.' },
        { label: 'Check the ticked buses', detail: 'Everything with a usual route is ticked already, with the route pre-filled.' },
        { label: 'Create', detail: 'One request per bus, reported per bus.' },
        { label: 'Read the result', detail: 'Created · skipped, because one already exists · refused, with the reason.' },
      ],
      rules: [
        { kind: 'must', text: 'Readiness first. Creating trips before that panel is clear produces trips that cannot run, and they look perfectly normal on the board.' },
        {
          kind: 'whatif',
          q: 'What if I do not want to do this every morning?',
          a: 'Turn on “Put each day’s trips on the board automatically” in Settings and set your operating days. Most schools never press this button.',
          to: '/settings',
          toLabel: 'Settings',
        },
        {
          kind: 'whatif',
          q: 'What if the date is a declared holiday?',
          a: 'It is refused, and the drawer offers an override. Tick it only if the buses really are running that day.',
          to: '/calendar',
          toLabel: 'Calendar',
        },
        {
          kind: 'whatif',
          q: 'What if a trip already exists for that bus?',
          a: 'It is reported as skipped, not as an error. One trip per bus, per direction, per date is enforced by the database — pressing twice cannot duplicate a morning.',
        },
        {
          kind: 'whatif',
          q: 'What if it refuses, naming a missing person?',
          a: 'That bus has no crew. Go back to stage 5, or assign the crew on the trip itself from the readiness panel.',
        },
      ],
      skip: 'No trip means no crew screen, no tracking, no attendance and nothing for a parent to watch. The day does not exist as far as the product is concerned.',
      done: 'The trips are listed for that date, each with a bus and crew names, and the readiness panel says every bus is ready.',
    },

    /* 8 ------------------------------------------------------------- */
    {
      id: 'the-day',
      short: 'The day',
      title: 'The crew take it from here',
      icon: 'play',
      required: false,
      where: { to: '/crew', label: 'The crew screen' },
      why: 'Nothing below is the office’s to do. It is here so you know what the people you set up are about to see, and what will happen if a piece is missing.',
      steps: [
        { label: 'The driver signs in', detail: 'Today’s trip is the whole screen. Nothing to hunt for.' },
        { label: 'Vehicle check', detail: 'If the school requires one, there is no Start trip button until it is submitted.', to: '/crew/checklist', toLabel: 'Checks' },
        { label: 'Start trip', detail: 'Location reporting begins, and parents can watch from this moment.' },
        { label: 'Mark each child aboard', detail: 'The caretaker — or the driver, on a driver-only bus. Each one is an event with a time and a place.', to: '/crew/manifest', toLabel: 'Students' },
        { label: 'Mark them off at the school', detail: 'The parent is told, with the time.' },
        { label: 'End trip', detail: 'Refused if anybody is still marked aboard, and it names them.' },
      ],
      rules: [
        { kind: 'must', text: 'Everybody must be marked off before a trip can be completed. The crew cannot override this; an override needs the office.' },
        {
          kind: 'whatif',
          q: 'What if the driver sees nothing at all?',
          a: 'The trip names nobody, or their login was not created from their staff row. That is question 8 of this manual.',
          to: '/manual#trip-reaches-nobody',
          toLabel: 'The trip reaches nobody',
        },
        {
          kind: 'whatif',
          q: 'What if the bus breaks down?',
          a: 'The crew report it, and the office sends another bus from Safety. The children move across temporarily; their permanent seats are untouched.',
          to: '/safety',
          toLabel: 'Safety',
        },
        {
          kind: 'whatif',
          q: 'What if the signal drops and a child is marked twice?',
          a: 'Harmless. Attendance is sent with an identity of its own, so a second tap does not produce a second boarding.',
        },
      ],
      skip: null,
      done: 'The trip reads “Completed”, reconciled, with every child marked off.',
    },
  ],
};

export default JOURNEY;
