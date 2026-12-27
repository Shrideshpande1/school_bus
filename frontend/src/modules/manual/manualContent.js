/**
 * The manual's ten questions.
 *
 * Content only — no component, no logic. This is the one file to edit when the
 * product changes, and `tests/manual.test.jsx` holds it honest: every `to` in
 * here must name a path the router actually registers, so the day a screen is
 * renamed the suite fails instead of the manual quietly lying.
 *
 * It is written from the office's side, because that is where a day is
 * assembled. What the crew do and what a parent sees appear as nodes inside
 * those same flows rather than as separate chapters — the commonest confusion
 * in this product is not *what* a screen does but *who* is looking at it, and
 * splitting the audiences apart is what causes that.
 *
 * The source of truth for the order is `docs/WORKFLOWS.md` §0, and the rules
 * quoted in the gotchas are the real refusals the server issues.
 *
 * Entry shape:
 *   id       stable slug; also the URL hash, so `/manual#create-a-trip` works
 *   question the heading, in the words somebody would actually ask
 *   summary  one line, shown while the entry is closed
 *   answer   paragraphs of prose
 *   steps    numbered, each optionally linking into the real screen
 *   flow     see FlowChart.jsx
 *   gotchas  "if it refuses, this is why"
 */

export const MANUAL = [
  /* 1 --------------------------------------------------------------- */
  {
    id: 'the-order',
    question: 'I am starting from nothing. What order do I do things in?',
    summary:
      'Seven things, in this order: campus, bus, route, crew, children, trips, then the crew’s phone.',
    answer: [
      'Everything in this product hangs off a trip, and a trip cannot exist until six other things do. The order matters: each step needs the one before it, so doing them out of order is what makes the product feel like it is refusing for no reason.',
      'You do not have to remember this list. The Trips screen has a panel at the top called **Before the buses go** that checks all of it for every vehicle, says what is missing, and links to the screen that fixes it. Clear every red line on that panel and the day will run.',
    ],
    steps: [
      {
        text: 'Put the campus on the map. Settings → Campus address, with a pin. Every run leaves from it and ends on it, and until it exists no distance between a child’s home and their stop can be worked out.',
        to: '/settings',
        toLabel: 'Settings',
      },
      {
        text: 'Add a bus — fleet number, registration, capacity, and whether it runs with a driver and a caretaker or with a driver alone.',
        to: '/buses',
        toLabel: 'Buses',
      },
      {
        text: 'Build a route, add its stops in order, and add the school stop at the end.',
        to: '/routes',
        toLabel: 'Routes & stops',
      },
      {
        text: 'Add the driver, and the caretaker if the bus carries one. Each of them needs a sign-in account too — that is a second step, on the same row.',
        to: '/people',
        toLabel: 'Staff & parents',
      },
      {
        text: 'Say who usually drives which bus, from the bus’s own row.',
        to: '/buses',
        toLabel: 'Buses',
      },
      {
        text: 'Add the children and put each one on a bus with a pickup stop and a drop stop.',
        to: '/students',
        toLabel: 'Students',
      },
      {
        text: 'Create the day’s trips — or leave it to the product, which puts them on the board each operating day on its own.',
        to: '/trips',
        toLabel: 'Trips',
      },
      {
        text: 'The driver signs in on their phone, completes the vehicle check, and the Start trip button appears.',
      },
    ],
    flow: {
      title: 'From an empty school to a bus on the road',
      nodes: [
        { id: 'n1', kind: 'start', label: 'A school with nothing in it yet' },
        {
          id: 'n2',
          kind: 'step',
          actor: 'office',
          label: 'Campus address, with a pin',
          detail: 'Settings. Every route ends here, and distances are measured from it.',
          to: '/settings',
          toLabel: 'Settings',
        },
        {
          id: 'n3',
          kind: 'step',
          actor: 'office',
          label: 'A bus',
          detail: 'Fleet number, capacity, and how it is crewed.',
          to: '/buses',
          toLabel: 'Buses',
        },
        {
          id: 'n4',
          kind: 'step',
          actor: 'office',
          label: 'A route, its stops, and the school stop',
          to: '/routes',
          toLabel: 'Routes & stops',
        },
        {
          id: 'n5',
          kind: 'step',
          actor: 'office',
          label: 'A driver — and a caretaker, unless the bus is driver-only',
          detail: 'Each needs a staff record and, separately, a sign-in account.',
          to: '/people',
          toLabel: 'Staff & parents',
        },
        {
          id: 'n6',
          kind: 'step',
          actor: 'office',
          label: 'Put that crew on the bus',
          detail: 'The bus’s usual crew. A trip takes its crew from here when it is made.',
          to: '/buses',
          toLabel: 'Buses',
        },
        {
          id: 'n7',
          kind: 'step',
          actor: 'office',
          label: 'Children, each with a pickup and a drop stop',
          to: '/students',
          toLabel: 'Students',
        },
        {
          id: 'n8',
          kind: 'decision',
          label: 'Does every bus have a route, a crew and children?',
          branches: [
            { label: 'No', goto: 'n8a' },
            { label: 'Yes', goto: 'n9' },
          ],
        },
        {
          id: 'n8a',
          kind: 'blocked',
          indent: true,
          actor: 'office',
          label: '“Before the buses go” names what is missing',
          detail: 'One line per vehicle, each with a link to the screen that fixes it.',
          to: '/trips',
          toLabel: 'Trips',
        },
        {
          id: 'n9',
          kind: 'step',
          actor: 'office',
          label: 'Trips for the date',
          detail: 'Created by hand, or put on the board automatically each operating day.',
          to: '/trips',
          toLabel: 'Trips',
        },
        {
          id: 'n10',
          kind: 'step',
          actor: 'crew',
          label: 'The driver signs in and completes the vehicle check',
          to: '/crew',
          toLabel: 'The crew screen',
        },
        { id: 'n11', kind: 'end', actor: 'crew', label: 'Start trip appears. The day is running.' },
      ],
    },
    gotchas: [
      {
        title: 'You can do these in any order — but nothing works until all of them are done',
        body: 'Adding children before there is a bus to put them on is allowed; the trip simply will not appear. The readiness panel is the only place that tells you which of the seven is still outstanding.',
      },
    ],
  },

  /* 2 --------------------------------------------------------------- */
  {
    id: 'add-a-bus',
    question: 'How do I add a bus, and what does “driver only” mean?',
    summary: 'Buses → Add a bus. The crew mode is the field that matters most.',
    answer: [
      'A bus is the thing everything else attaches to: a route, a crew, children, and the day’s trips. Most of the form is paperwork — fleet number, registration, capacity — but one field changes how the product behaves for the rest of the vehicle’s life.',
      '**How it is crewed** has two settings. *Driver and caretaker* is the normal case: the driver drives, and the caretaker is the one who marks children on and off. *Driver only* is for a minivan or small bus that one person runs alone, and on that vehicle the driver records attendance because there is nobody else aboard to do it.',
      'That choice is read from the trip, not from the bus as it stands today. If you change a bus from driver-only to crewed tomorrow, the trips that already ran keep the rule they ran under — which is what makes yesterday’s attendance record mean anything.',
    ],
    steps: [
      { text: 'Open Buses and press Add a bus.', to: '/buses', toLabel: 'Buses' },
      { text: 'Fill in the fleet number, registration and seating capacity.' },
      { text: 'Choose how it is crewed — driver and caretaker, or driver only.' },
      {
        text: 'Set the route it usually runs, if you have built one already. You can come back for this.',
        to: '/routes',
        toLabel: 'Routes & stops',
      },
      { text: 'Save. The bus now appears on the readiness panel on Trips, with whatever it still needs.' },
    ],
    flow: {
      title: 'Adding a vehicle',
      nodes: [
        { id: 'n1', kind: 'start', actor: 'office', label: 'Buses → Add a bus', to: '/buses', toLabel: 'Buses' },
        { id: 'n2', kind: 'step', actor: 'office', label: 'Fleet number, registration, capacity' },
        {
          id: 'n3',
          kind: 'decision',
          label: 'Does somebody ride with the children, or does the driver run it alone?',
          branches: [
            { label: 'Alone', goto: 'n3a' },
            { label: 'With a caretaker', goto: 'n3b' },
          ],
        },
        {
          id: 'n3a',
          kind: 'step',
          indent: true,
          actor: 'office',
          label: 'Driver only',
          detail: 'The driver marks children on and off. No caretaker may be named on this bus.',
        },
        {
          id: 'n3b',
          kind: 'step',
          indent: true,
          actor: 'office',
          label: 'Driver and caretaker',
          detail: 'Only the caretaker may mark children on and off.',
        },
        {
          id: 'n4',
          kind: 'step',
          actor: 'office',
          label: 'Set the route it usually runs',
          detail: 'Optional now, required before a trip can be made for it.',
        },
        { id: 'n5', kind: 'end', label: 'The bus appears on the readiness panel, with what it still needs' },
      ],
    },
    gotchas: [
      {
        title: 'A driver-only bus cannot be given a caretaker',
        body: 'The form will not offer one, and the server refuses it. If a vehicle really does carry a second person, change how it is crewed first.',
      },
      {
        title: 'Capacity is enforced when children are assigned, not here',
        body: 'Putting a forty-first child on a forty-seat bus is refused on the Students screen, with the option to go ahead if you mean it.',
      },
    ],
  },

  /* 3 --------------------------------------------------------------- */
  {
    id: 'route-and-stops',
    question: 'How do I build a route and its stops?',
    summary: 'Routes & stops → add the route, then its stops in order, then the school stop.',
    answer: [
      'A route is an ordered list of stops ending at the school. The order is the order the bus drives them in the morning; the afternoon is the same list in reverse, so you only build it once.',
      'The last stop is the school itself, and there is a button for it — **Add the school stop** copies the campus address and pin straight in. A route may have exactly one school stop, so pressing it twice changes nothing.',
      'Stops are what children are attached to. A child is not assigned to a route; they are assigned to a pickup stop and a drop stop on it, which is why the stops have to exist before anybody can be put on the bus.',
    ],
    steps: [
      { text: 'Open Routes & stops and add a route — a name, a code and the area it covers.', to: '/routes', toLabel: 'Routes & stops' },
      { text: 'Select the route to open its stops.' },
      { text: 'Add each stop with its address and pin, in driving order. Use the arrows to move one up or down if you add it out of sequence.' },
      { text: 'Press Add the school stop. It takes the campus address from Settings.', to: '/settings', toLabel: 'Settings' },
      { text: 'Go back to the bus and set this as the route it usually runs.', to: '/buses', toLabel: 'Buses' },
    ],
    flow: {
      title: 'Building a route',
      nodes: [
        { id: 'n1', kind: 'start', actor: 'office', label: 'Routes & stops → Add route', to: '/routes', toLabel: 'Routes & stops' },
        { id: 'n2', kind: 'step', actor: 'office', label: 'Name, code, area, and the times it runs' },
        {
          id: 'n3',
          kind: 'step',
          actor: 'office',
          label: 'Add each stop in driving order',
          detail: 'Address and a pin. The order here is the order the bus drives.',
        },
        {
          id: 'n4',
          kind: 'decision',
          label: 'Is the campus address set in Settings?',
          branches: [
            { label: 'No', goto: 'n4a' },
            { label: 'Yes', goto: 'n5' },
          ],
        },
        {
          id: 'n4a',
          kind: 'blocked',
          indent: true,
          actor: 'office',
          label: 'Set the campus address first',
          detail: 'The school stop is a copy of it, so there is nothing to copy.',
          to: '/settings',
          toLabel: 'Settings',
        },
        {
          id: 'n5',
          kind: 'step',
          actor: 'office',
          label: 'Add the school stop',
          detail: 'One per route. The run ends here in the morning and starts here in the afternoon.',
        },
        {
          id: 'n6',
          kind: 'step',
          actor: 'office',
          label: 'Set it as the bus’s usual route',
          to: '/buses',
          toLabel: 'Buses',
        },
        { id: 'n7', kind: 'end', label: 'Children can now be given a pickup and a drop stop on it' },
      ],
    },
    gotchas: [
      {
        title: 'A route with no school stop will not carry anybody home',
        body: 'The readiness panel flags it. Nothing else will.',
      },
      {
        title: 'Reordering stops does not move the children on them',
        body: 'A child is attached to a stop, not to a position in the list, so moving a stop up or down is safe.',
      },
    ],
  },

  /* 4 --------------------------------------------------------------- */
  {
    id: 'add-crew',
    question: 'How do I add a driver or a caretaker — and how do they get a login?',
    summary: 'Two separate things: a staff record, and then a sign-in account on the same row.',
    answer: [
      'This is the step people miss, and the symptom is always the same: the trip looks fine in the office and the driver’s phone shows an empty day.',
      'A **staff record** is the person on your roster — their name, their phone, their licence number and its expiry, their police verification. A **sign-in account** is a username and password that opens the app. They are deliberately separate, because most schools have people on the roster who never open the app at all.',
      'A driver who has a staff record but no account cannot sign in. A driver who has an account but whose account is not linked to their staff record signs in successfully and sees nothing, because a trip is matched to a person by their staff record, not by their email.',
      'Creating the login from the staff row does both at once, which is why it is the only way worth using.',
    ],
    steps: [
      { text: 'Open Staff & parents and choose the Drivers or Caretakers tab.', to: '/people', toLabel: 'Staff & parents' },
      { text: 'Press Add driver (or Add caretaker). Fill in the name and phone.' },
      { text: 'Say who employs them — the school, or a contractor. If a contractor, name which one.', to: '/contractors', toLabel: 'Contractors' },
      { text: 'Fill in the compliance dates: licence number and expiry, police verification, medical for a driver; police verification, training and first aid for a caretaker.' },
      { text: 'Save, then on that person’s row press the Create a login icon.' },
      { text: 'A temporary password is shown once. Give it to them; they change it when they first sign in.' },
    ],
    flow: {
      title: 'A person who can actually sign in',
      nodes: [
        { id: 'n1', kind: 'start', actor: 'office', label: 'Staff & parents → Drivers', to: '/people', toLabel: 'Staff & parents' },
        {
          id: 'n2',
          kind: 'step',
          actor: 'office',
          label: 'Add the staff record',
          detail: 'Name, phone, employer, and the licence and verification dates.',
        },
        {
          id: 'n3',
          kind: 'decision',
          label: 'Does this person need to open the app?',
          branches: [
            { label: 'No', goto: 'n3a' },
            { label: 'Yes', goto: 'n4' },
          ],
        },
        {
          id: 'n3a',
          kind: 'note',
          indent: true,
          label: 'Leave it there',
          detail: 'A roster entry with no login is a normal, supported thing.',
        },
        {
          id: 'n4',
          kind: 'step',
          actor: 'office',
          label: 'Create a login from their row',
          detail: 'This links the account to the staff record. That link is what makes trips reach them.',
        },
        {
          id: 'n5',
          kind: 'step',
          actor: 'office',
          label: 'Hand over the temporary password',
          detail: 'Shown once, and never again. Write it down before closing the dialog.',
        },
        {
          id: 'n6',
          kind: 'end',
          actor: 'crew',
          label: 'They sign in and see the trips that name them',
          to: '/crew',
          toLabel: 'The crew screen',
        },
      ],
    },
    gotchas: [
      {
        title: 'The temporary password is shown exactly once',
        body: 'If it is lost, create a new one from the same row rather than hunting for the old one.',
      },
      {
        title: 'An account made from the Parents tab is not a driver',
        body: 'Role is decided when the account is created. Create a crew login from the crew member’s own row, never from the parent list.',
      },
      {
        title: 'A licence that has expired is not blocked here',
        body: 'The date is recorded so the office can see it coming. Acting on it is the office’s job.',
      },
    ],
  },

  /* 5 --------------------------------------------------------------- */
  {
    id: 'crew-on-a-bus',
    question: 'How do I say who usually drives which bus?',
    summary: 'Buses → the crew action on the bus’s row. This is the usual crew, not a particular day’s.',
    answer: [
      'Each bus carries a usual driver and, unless it is driver-only, a usual caretaker. When a trip is created for that bus, it takes its crew from here.',
      'The word *usual* is the important one. A trip keeps its own copy of who ran it, so changing the bus’s crew today never rewrites who took the children yesterday. If you need to change who is on a trip that has not started yet, do that from the trip itself rather than here.',
      'Any of the school’s crew may be put on any bus. A contractor’s own people are sorted to the top of the list and every name says who employs them, because a school covering a contractor’s route with its own driver is ordinary and the list should not hide it.',
    ],
    steps: [
      { text: 'Open Buses and find the vehicle.', to: '/buses', toLabel: 'Buses' },
      { text: 'Press the crew action on its row.' },
      { text: 'Choose the usual driver.' },
      { text: 'Choose the usual caretaker. On a driver-only bus this field is not offered.' },
      { text: 'Save. The readiness panel on Trips should now show this bus as ready.', to: '/trips', toLabel: 'Trips' },
    ],
    flow: {
      title: 'Putting a crew on a vehicle',
      nodes: [
        { id: 'n1', kind: 'start', actor: 'office', label: 'Buses → the bus’s crew action', to: '/buses', toLabel: 'Buses' },
        { id: 'n2', kind: 'step', actor: 'office', label: 'Choose the usual driver' },
        {
          id: 'n3',
          kind: 'decision',
          label: 'How is this bus crewed?',
          branches: [
            { label: 'Driver only', goto: 'n3a' },
            { label: 'Driver and caretaker', goto: 'n3b' },
          ],
        },
        {
          id: 'n3a',
          kind: 'note',
          indent: true,
          label: 'No caretaker field is offered',
          detail: 'The driver records attendance on this vehicle.',
        },
        { id: 'n3b', kind: 'step', indent: true, actor: 'office', label: 'Choose the usual caretaker' },
        {
          id: 'n4',
          kind: 'note',
          actor: 'system',
          label: 'Trips made from now on take this crew',
          detail: 'Trips that already ran keep the names they ran with.',
        },
        { id: 'n5', kind: 'end', label: 'The bus reads as ready on the Trips panel', to: '/trips', toLabel: 'Trips' },
      ],
    },
    gotchas: [
      {
        title: 'Changing the usual crew does not re-crew today’s trip',
        body: 'A trip already on the board keeps its own driver and caretaker. Change that one from the trip, before it starts.',
        to: '/trips',
        toLabel: 'Trips',
      },
    ],
  },

  /* 6 --------------------------------------------------------------- */
  {
    id: 'students-on-a-bus',
    question: 'How do I add children and put them on a bus?',
    summary: 'Students → Add (or Import), then assign transport: a bus, a route, a pickup stop and a drop stop.',
    answer: [
      'Adding a child to the school and putting that child on a bus are two steps. A school has children who walk, and the product does not assume otherwise.',
      'An assignment names four things: the bus, the route, the pickup stop and the drop stop, plus whether the child travels in the morning, the afternoon or both. If the child has a home address the nearest stops are suggested with the distance to each; a child created without one inherits their first linked parent’s address as a copy, so a later change to the parent’s address does not silently move the child.',
      'Moving a child to another bus never edits the old assignment. The old one is closed and a new one opened, so the transport history stays true — which matters the day somebody asks which bus a child was on in March.',
    ],
    steps: [
      { text: 'Open Students. Add one, or import a spreadsheet of them.', to: '/students', toLabel: 'Students' },
      { text: 'Give the child a class and section, and a home address if you have it.' },
      { text: 'Link the parent’s account so they can watch the bus.', to: '/people', toLabel: 'Staff & parents' },
      { text: 'On the child’s row, assign transport.' },
      { text: 'Choose the bus and the route, then the pickup stop and the drop stop. Nearest stops are suggested if there is an address to measure from.' },
      { text: 'Choose morning, afternoon or both, and save.' },
    ],
    flow: {
      title: 'A child onto a bus',
      nodes: [
        { id: 'n1', kind: 'start', actor: 'office', label: 'Students → Add student, or Import', to: '/students', toLabel: 'Students' },
        { id: 'n2', kind: 'step', actor: 'office', label: 'Class, section, and a home address if known' },
        {
          id: 'n3',
          kind: 'step',
          actor: 'office',
          label: 'Link the parent account',
          detail: 'Without this link the parent sees no bus at all.',
          to: '/people',
          toLabel: 'Staff & parents',
        },
        { id: 'n4', kind: 'step', actor: 'office', label: 'Assign transport: bus and route' },
        {
          id: 'n5',
          kind: 'step',
          actor: 'office',
          label: 'Pickup stop and drop stop',
          detail: 'With an address on file, the nearest stops are offered with the distance to each.',
        },
        {
          id: 'n6',
          kind: 'decision',
          label: 'Is the bus already full?',
          branches: [
            { label: 'Yes', goto: 'n6a' },
            { label: 'No', goto: 'n7' },
          ],
        },
        {
          id: 'n6a',
          kind: 'blocked',
          indent: true,
          actor: 'office',
          label: 'Over capacity — refused, with the option to go ahead',
          detail: 'The seat count is real. Overriding it is a decision somebody makes, not a default.',
        },
        {
          id: 'n7',
          kind: 'note',
          actor: 'system',
          label: 'An earlier assignment is closed, not overwritten',
          detail: 'The child’s transport history keeps both records.',
        },
        {
          id: 'n8',
          kind: 'end',
          actor: 'parent',
          label: 'The parent can now see the child’s bus, route and stops',
          to: '/family',
          toLabel: 'The parent view',
        },
      ],
    },
    gotchas: [
      {
        title: 'A child with no assignment is on no manifest',
        body: 'They will not appear on the crew’s student list, and nothing will say why.',
      },
      {
        title: 'Children sitting far from their stop are flagged',
        body: 'The Students screen names children more than 800 m from the stop they were given, and separately those with no address to check against.',
        to: '/students',
        toLabel: 'Students',
      },
    ],
  },

  /* 7 --------------------------------------------------------------- */
  {
    id: 'create-a-trip',
    question: 'How do I create a trip?',
    summary:
      'Trips → read the readiness panel first, then Create trips. One trip per bus, per direction, per date.',
    answer: [
      'A trip is **one vehicle, one route, one direction, one date**. A morning for a fleet of eight buses is eight trips, not one. That is the single fact that makes the rest of this screen make sense.',
      'Start at the top of the Trips screen, not at the button. The panel called **Before the buses go** checks every vehicle for the things a trip needs — a route, a driver, a caretaker where one is required, children assigned — and names what is missing with a link to the screen that fixes it. Creating trips before that panel is clear produces trips that cannot run.',
      'Then press Create trips. Pick the date and the direction, morning or afternoon. Every bus that has a route is already ticked and pre-filled with the route it usually runs, because the usual case is "create today for everything". Untick any you do not want.',
      'Each bus is created separately and reported separately. One bus failing does not lose the other seven. A bus that already has a trip for that date and direction is reported as **skipped**, not as an error — creating the same morning twice is impossible by design, and that is a safeguard, not a failure.',
      'Most schools never press this button. If **Put each day’s trips on the board automatically** is on in Settings, the day’s trips are created for you on every operating day. This screen is for the exceptions: an extra run, a Saturday, a date you want on the board early.',
    ],
    steps: [
      { text: 'Open Trips.', to: '/trips', toLabel: 'Trips' },
      { text: 'Read “Before the buses go”. Clear every red line before going on.' },
      { text: 'Press Create trips.' },
      { text: 'Set the date, and choose Morning or Afternoon.' },
      { text: 'Check the list of buses. Each one shows the route it will run and anything it is still missing.' },
      { text: 'Create. Read the per-bus result: created, skipped, or the reason it refused.' },
      {
        text: 'If you want this to happen on its own every day, turn on automatic trips in Settings and set your operating days.',
        to: '/settings',
        toLabel: 'Settings',
      },
    ],
    flow: {
      title: 'Creating a day of trips',
      nodes: [
        { id: 'n1', kind: 'start', actor: 'office', label: 'Trips', to: '/trips', toLabel: 'Trips' },
        {
          id: 'n2',
          kind: 'decision',
          label: 'Does “Before the buses go” show every bus ready?',
          branches: [
            { label: 'No', goto: 'n2a' },
            { label: 'Yes', goto: 'n3' },
          ],
        },
        {
          id: 'n2a',
          kind: 'blocked',
          indent: true,
          actor: 'office',
          label: 'Fix what it names, line by line',
          detail: 'Missing route, missing driver, missing caretaker, no children assigned. Each line links to its screen.',
        },
        { id: 'n3', kind: 'step', actor: 'office', label: 'Press Create trips' },
        {
          id: 'n4',
          kind: 'step',
          actor: 'office',
          label: 'Date, and Morning or Afternoon',
          detail: 'One trip per bus per direction per date.',
        },
        {
          id: 'n5',
          kind: 'decision',
          label: 'Is that date a declared holiday?',
          branches: [
            { label: 'Yes', goto: 'n5a' },
            { label: 'No', goto: 'n6' },
          ],
        },
        {
          id: 'n5a',
          kind: 'blocked',
          indent: true,
          actor: 'office',
          label: 'Refused, unless you say it is an exception',
          detail: 'Tick the override in the drawer if the buses really are running.',
          to: '/calendar',
          toLabel: 'Calendar',
        },
        {
          id: 'n6',
          kind: 'step',
          actor: 'office',
          label: 'Tick the buses and confirm their routes',
          detail: 'Everything with a usual route is ticked already.',
        },
        {
          id: 'n7',
          kind: 'step',
          actor: 'system',
          label: 'One request per bus, reported per bus',
          detail: 'Created · skipped, because a trip already exists · refused, with the reason.',
        },
        {
          id: 'n8',
          kind: 'note',
          actor: 'parent',
          label: 'Parents see nothing yet',
          detail: 'A scheduled trip is a plan. A parent sees the bus when it starts moving.',
        },
        {
          id: 'n9',
          kind: 'end',
          actor: 'crew',
          label: 'The trip appears on the phone of the crew named on it',
          to: '/crew',
          toLabel: 'The crew screen',
        },
      ],
    },
    gotchas: [
      {
        title: '“A trip already exists for this bus” is not an error',
        body: 'One trip per bus, per direction, per date is enforced by the database. A repeat press is reported as a skip and changes nothing.',
      },
      {
        title: 'A trip is never created without a crew',
        body: 'It refuses and names the person who is missing. This is deliberate: a trip nobody can run looks correct on the board and is invisible on the bus.',
      },
      {
        title: 'Nothing appears on a non-operating day',
        body: 'If the weekday is not in the school’s operating days, automatic creation skips it. You can still create by hand from this screen.',
        to: '/settings',
        toLabel: 'Settings',
      },
      {
        title: 'Still nothing on the driver’s phone?',
        body: 'That is a different problem with a different fix — see the next question.',
        to: '/manual#trip-reaches-nobody',
        toLabel: 'The trip reaches nobody',
      },
    ],
  },

  /* 8 --------------------------------------------------------------- */
  {
    id: 'trip-reaches-nobody',
    question: 'The trip is on the board but the driver sees nothing. Why?',
    summary: 'The trip names nobody, or it names somebody whose account is not linked to their staff record.',
    answer: [
      'The crew app does not show "today’s trips". It shows **the trips that name you**. The match is made against the driver’s and caretaker’s staff records, through the staff record the signed-in account is linked to.',
      'So there are exactly two ways for a trip to reach nobody. Either the trip has no driver on it, or it has one whose sign-in account was never linked to that staff record.',
      'The first is visible: the readiness panel on Trips puts it at the very top, in red, with an **Assign crew** button on each affected trip. It is first in that panel precisely because it is invisible everywhere else — the board shows a perfectly normal trip and the phone shows an empty day, and neither says a word about the other.',
      'The product also repairs this on its own where it can: on the next read of the day, a crewless trip adopts whatever crew the bus names now. Assigning by hand is the faster path when somebody is standing at a bus.',
    ],
    steps: [
      { text: 'Open Trips and look at the top of “Before the buses go”.', to: '/trips', toLabel: 'Trips' },
      { text: 'If it says trips have nobody on them, press Assign crew on the affected trip.' },
      { text: 'Choose the driver, and the caretaker if the bus carries one. Save.' },
      {
        text: 'If the trip already names the right person, check that person has a sign-in account created from their staff row — not a standalone account.',
        to: '/people',
        toLabel: 'Staff & parents',
      },
      { text: 'Ask them to sign out and back in. The trip should now be on their screen.' },
    ],
    flow: {
      title: 'Finding out why a trip reaches nobody',
      nodes: [
        {
          id: 'n1',
          kind: 'start',
          actor: 'crew',
          label: 'The driver signs in and sees an empty day',
        },
        {
          id: 'n2',
          kind: 'decision',
          label: 'Does the trip name a driver at all?',
          branches: [
            { label: 'No', goto: 'n2a' },
            { label: 'Yes', goto: 'n3' },
          ],
        },
        {
          id: 'n2a',
          kind: 'blocked',
          indent: true,
          actor: 'office',
          label: 'Assign crew, from the readiness panel',
          detail: 'The red block at the top of “Before the buses go” lists every crewless trip.',
          to: '/trips',
          toLabel: 'Trips',
        },
        {
          id: 'n3',
          kind: 'decision',
          label: 'Is it the person who is actually signed in?',
          branches: [
            { label: 'No', goto: 'n3a' },
            { label: 'Yes', goto: 'n4' },
          ],
        },
        {
          id: 'n3a',
          kind: 'blocked',
          indent: true,
          actor: 'office',
          label: 'Change the crew on the trip',
          detail: 'Allowed up until the trip starts. After that the names are a record, not a plan.',
          to: '/trips',
          toLabel: 'Trips',
        },
        {
          id: 'n4',
          kind: 'decision',
          label: 'Was their login created from their staff row?',
          branches: [
            { label: 'No', goto: 'n4a' },
            { label: 'Yes', goto: 'n5' },
          ],
        },
        {
          id: 'n4a',
          kind: 'blocked',
          indent: true,
          actor: 'office',
          label: 'The account is not linked to the staff record',
          detail: 'Create the login from the person’s row on Staff & parents, which makes the link.',
          to: '/people',
          toLabel: 'Staff & parents',
        },
        {
          id: 'n5',
          kind: 'step',
          actor: 'crew',
          label: 'Sign out and back in',
        },
        { id: 'n6', kind: 'end', actor: 'crew', label: 'The trip is on their screen', to: '/crew', toLabel: 'The crew screen' },
      ],
    },
    gotchas: [
      {
        title: 'Crew can only be changed before the trip starts',
        body: 'Once a run is under way the names on it are the record of who took the children, and the product will not let them be edited.',
      },
      {
        title: 'A caretaker sees the trip too',
        body: 'On a bus with a caretaker, both of them see it, and only the caretaker may mark children on and off.',
      },
    ],
  },

  /* 9 --------------------------------------------------------------- */
  {
    id: 'the-day',
    question: 'What happens on the day, from the crew’s phone?',
    summary: 'Sign in → vehicle check → start → mark children on → mark them off → end.',
    answer: [
      'The crew screen shows one thing: today’s trip, and the single action that comes next. It is built for one hand on a moving bus, so there is never a menu to hunt through.',
      'If the school requires a vehicle check, the Start trip button does not appear until the driver has submitted it. That gate is a setting; turning it off removes the gate.',
      'Once the trip starts the bus reports its position, and from that moment parents can watch it. The caretaker marks each child aboard at their stop and off again at the school — or the driver does, on a driver-only bus. Each of those is an event with a time and a place, not a tick box, which is why a parent gets a notification and why the record survives being asked about months later.',
      'Ending the trip is the other heavy action. If a child is still marked aboard, the product refuses to complete the run and says who. That is deliberate, and it is not something the crew can wave away — an override needs the office.',
    ],
    steps: [
      { text: 'The driver signs in. Today’s trip is the whole screen.', to: '/crew', toLabel: 'The crew screen' },
      { text: 'Complete the vehicle check, if the school requires one.', to: '/crew/checklist', toLabel: 'Checks' },
      { text: 'Press Start trip. Location reporting begins.' },
      { text: 'At each stop, mark the children aboard from the student list.', to: '/crew/manifest', toLabel: 'Students' },
      { text: 'At the school, mark them off.' },
      { text: 'Press End trip. If anybody is still aboard, it refuses and names them.' },
    ],
    flow: {
      title: 'A morning run',
      nodes: [
        { id: 'n1', kind: 'start', actor: 'crew', label: 'Driver signs in', to: '/crew', toLabel: 'The crew screen' },
        {
          id: 'n2',
          kind: 'decision',
          label: 'Does the school require a vehicle check?',
          branches: [
            { label: 'Yes', goto: 'n2a' },
            { label: 'No', goto: 'n3' },
          ],
        },
        {
          id: 'n2a',
          kind: 'step',
          indent: true,
          actor: 'crew',
          label: 'Submit the check',
          detail: 'Until it is submitted, there is no Start trip button.',
          to: '/crew/checklist',
          toLabel: 'Checks',
        },
        { id: 'n3', kind: 'step', actor: 'crew', label: 'Start trip' },
        {
          id: 'n4',
          kind: 'note',
          actor: 'parent',
          label: 'The bus appears on the parent’s map',
          detail: 'Live position, from this moment until the run ends.',
          to: '/family/track',
          toLabel: 'The parent’s map',
        },
        {
          id: 'n5',
          kind: 'step',
          actor: 'crew',
          label: 'Mark each child aboard at their stop',
          detail: 'The caretaker — or the driver, on a driver-only bus.',
          to: '/crew/manifest',
          toLabel: 'Students',
        },
        {
          id: 'n6',
          kind: 'note',
          actor: 'parent',
          label: 'The parent is told their child boarded',
          detail: 'With the time and the stop.',
        },
        { id: 'n7', kind: 'step', actor: 'crew', label: 'Mark them off at the school' },
        {
          id: 'n8',
          kind: 'decision',
          label: 'Is anybody still marked aboard?',
          branches: [
            { label: 'Yes', goto: 'n8a' },
            { label: 'No', goto: 'n9' },
          ],
        },
        {
          id: 'n8a',
          kind: 'blocked',
          indent: true,
          actor: 'crew',
          label: 'End trip is refused, and the child is named',
          detail: 'The crew cannot override this. The screen says who to call.',
        },
        { id: 'n9', kind: 'end', actor: 'crew', label: 'Trip complete, and reconciled' },
      ],
    },
    gotchas: [
      {
        title: 'On a bus with a caretaker, the driver may not mark attendance',
        body: 'They can still see the list — in a breakdown or an evacuation, "who is on my bus" is a safety question. Recording is the caretaker’s.',
      },
      {
        title: 'Marking a child twice is harmless',
        body: 'Attendance is sent with an identity of its own, so a flaky signal and a second tap do not produce two boardings.',
      },
    ],
  },

  /* 10 -------------------------------------------------------------- */
  {
    id: 'when-it-goes-wrong',
    question: 'A bus breaks down, or there is an emergency — what then?',
    summary: 'The crew report it from their phone; the office sends another bus from Safety.',
    answer: [
      'There are two different buttons on the crew screen and they mean different things. **SOS** is an emergency: somebody is hurt or in danger, and it goes straight to the school with the bus, the trip, the crew and the location attached. **Report a breakdown** is a vehicle problem, and it opens an incident the office can act on.',
      'The office works both from Safety. A breakdown with the bus off the road shows a **Send another bus** action on its row: choose the replacement, and the children aboard move across to it.',
      'The replacement is temporary and it expires. It does not touch the permanent assignment, so tomorrow every child is back on their own bus without anybody having to put them there. That rule is not a convenience — losing a permanent assignment during a breakdown is how a child ends up on no manifest at all the next morning.',
      'An emergency stays open until somebody resolves it with a note. Emergency and safety records are kept to the school’s retention policy and are never quietly deleted.',
    ],
    steps: [
      { text: 'The crew press SOS for an emergency, or report a breakdown from the trip screen.', to: '/crew', toLabel: 'The crew screen' },
      { text: 'The office opens Safety. Emergencies, breakdowns and route deviations are its three tabs.', to: '/safety', toLabel: 'Safety' },
      { text: 'For a vehicle off the road, press Send another bus on its row and choose the replacement.' },
      { text: 'The children aboard are moved to the replacement bus, and their parents are told.' },
      { text: 'Resolve the emergency with a note when it is over. The record stays.' },
    ],
    flow: {
      title: 'A bus off the road, mid-run',
      nodes: [
        {
          id: 'n1',
          kind: 'start',
          actor: 'crew',
          label: 'The bus stops. The crew report it.',
          detail: 'SOS for danger to a person; Report a breakdown for the vehicle.',
          to: '/crew',
          toLabel: 'The crew screen',
        },
        {
          id: 'n2',
          kind: 'decision',
          label: 'Is anybody in danger?',
          branches: [
            { label: 'Yes', goto: 'n2a' },
            { label: 'No', goto: 'n3' },
          ],
        },
        {
          id: 'n2a',
          kind: 'blocked',
          indent: true,
          actor: 'crew',
          label: 'SOS — bus, trip, crew and location, sent at once',
          detail: 'It stays open until the office resolves it with a note.',
          to: '/crew/emergency',
          toLabel: 'Emergency',
        },
        {
          id: 'n3',
          kind: 'step',
          actor: 'office',
          label: 'Safety → Breakdowns & incidents',
          detail: 'Vehicles off the road with no replacement sent are called out at the top.',
          to: '/safety',
          toLabel: 'Safety',
        },
        {
          id: 'n4',
          kind: 'step',
          actor: 'office',
          label: 'Send another bus',
          detail: 'Choose the replacement from the fleet.',
        },
        {
          id: 'n5',
          kind: 'step',
          actor: 'system',
          label: 'The children aboard move to the replacement',
          detail: 'Temporary, and it expires. The permanent assignment is untouched.',
        },
        {
          id: 'n6',
          kind: 'note',
          actor: 'parent',
          label: 'Affected parents are told, and can follow the new bus',
          to: '/family/track',
          toLabel: 'The parent’s map',
        },
        {
          id: 'n7',
          kind: 'step',
          actor: 'office',
          label: 'Resolve it with a note when it is over',
        },
        { id: 'n8', kind: 'end', label: 'The record is kept. Tomorrow every child is back on their own bus.' },
      ],
    },
    gotchas: [
      {
        title: 'Never fix a breakdown by reassigning children to the other bus',
        body: 'That rewrites where they belong. Send a replacement instead: it is temporary, it expires, and the permanent assignment survives.',
      },
      {
        title: 'A route deviation is not a breakdown',
        body: 'It is detected automatically when a bus leaves its route, and it has its own tab on Safety with a reason to record.',
        to: '/safety',
        toLabel: 'Safety',
      },
    ],
  },
];

export default MANUAL;
