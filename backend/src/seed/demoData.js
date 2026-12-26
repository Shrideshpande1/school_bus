/**
 * The demo tenant's content.
 *
 * Exactly the scenario from the product brief: XYZ Public School, two
 * contractors, eight buses, four routes. Kept as data rather than code so the
 * seeder stays readable and the shape of a real school is visible at a glance.
 *
 * Coordinates are real places in and around Latur, Maharashtra, so the routes
 * follow actual roads on the map and the geofences sit on real junctions. A
 * demo on synthetic coordinates in the ocean teaches nothing about whether the
 * corridor width is sensible.
 */

export const SCHOOL = {
  name: 'XYZ Public School',
  slug: 'xyz-public-school',
  address: {
    line1: 'Barshi Road',
    city: 'Latur',
    state: 'Maharashtra',
    postalCode: '413512',
    country: 'India',
  },
  // The school gate — every route begins or ends here.
  location: { lat: 18.4088, lng: 76.5604 },
  timezone: 'Asia/Kolkata',
};

export const CONTRACTORS = [
  {
    key: 'abc',
    name: 'ABC Transport',
    legalName: 'ABC Transport Services Pvt Ltd',
    contactPerson: 'Vikram Shinde',
    phone: '+91 98765 43210',
    email: 'ops@abctransport.test',
  },
  {
    key: 'sharada',
    name: 'Sharada Travels',
    legalName: 'Sharada Travels & Logistics',
    contactPerson: 'Manisha Kale',
    phone: '+91 98765 43211',
    email: 'ops@sharadatravels.test',
  },
];

/**
 * Nine vehicles: four from each contractor, matching the brief, plus two
 * school-owned and one school-owned minivan. The ownership model is exercised
 * rather than just declared — a seed where every bus is contracted would never
 * catch a bug in the school-owned branch — and the van does the same for the
 * one-person crew mode.
 */
export const BUSES = [
  { fleetNumber: 'BUS-001', registration: 'MH-24-AB-1001', contractor: 'abc', capacity: 42, make: 'Tata', model: 'LP 909' },
  { fleetNumber: 'BUS-002', registration: 'MH-24-AB-1002', contractor: 'abc', capacity: 42, make: 'Tata', model: 'LP 909' },
  { fleetNumber: 'BUS-003', registration: 'MH-24-AB-1003', contractor: 'abc', capacity: 36, make: 'Eicher', model: 'Skyline' },
  { fleetNumber: 'BUS-004', registration: 'MH-24-AB-1004', contractor: 'abc', capacity: 36, make: 'Eicher', model: 'Skyline' },
  { fleetNumber: 'BUS-005', registration: 'MH-24-CD-2005', contractor: 'sharada', capacity: 40, make: 'Ashok Leyland', model: 'Sunshine' },
  { fleetNumber: 'BUS-006', registration: 'MH-24-CD-2006', contractor: 'sharada', capacity: 40, make: 'Ashok Leyland', model: 'Sunshine' },
  { fleetNumber: 'BUS-007', registration: 'MH-24-EF-3007', contractor: null, capacity: 32, make: 'Force', model: 'Traveller' },
  { fleetNumber: 'BUS-008', registration: 'MH-24-EF-3008', contractor: null, capacity: 32, make: 'Force', model: 'Traveller' },
  /*
   * The minivan. Sixteen seats, one person aboard, and the reason `crewMode`
   * exists: on this vehicle the driver owns the student manifest because there
   * is nobody else to own it. Seeded so that the one-person flow is exercised
   * by every demo and every run of the simulator, rather than being a branch
   * nobody walks down.
   */
  { fleetNumber: 'VAN-009', registration: 'MH-24-EF-3009', contractor: null, capacity: 16, make: 'Maruti', model: 'Eeco', crewMode: 'DRIVER_ONLY' },
];

/**
 * Four routes radiating from the school.
 *
 * `path` follows roads rather than connecting stops in straight lines, because
 * deviation detection measures distance from the corridor — a straight line
 * across a block would flag a bus on the correct road.
 */
export const ROUTES = [
  {
    key: 'west',
    name: 'Route West — Latur Market',
    code: 'RW01',
    area: 'Latur West',
    morningStartTime: '06:50',
    afternoonStartTime: '14:30',
    corridorMeters: 150,
    path: [
      { lat: 18.3990, lng: 76.5520 },
      { lat: 18.4020, lng: 76.5548 },
      { lat: 18.4051, lng: 76.5575 },
      { lat: 18.4088, lng: 76.5604 },
    ],
    stops: [
      { name: 'Latur Market', landmark: 'Opposite the vegetable market', lat: 18.3990, lng: 76.5520, morning: '06:50', afternoon: '15:10', radius: 120 },
      { name: 'Ganj Golai', landmark: 'By the clock tower', lat: 18.4020, lng: 76.5548, morning: '07:02', afternoon: '14:58', radius: 100 },
      { name: 'Shivaji Chowk', landmark: 'Next to the petrol pump', lat: 18.4051, lng: 76.5575, morning: '07:14', afternoon: '14:46', radius: 100 },
      { name: 'School Gate', landmark: 'Main entrance', lat: 18.4088, lng: 76.5604, morning: '07:40', afternoon: '14:30', radius: 80, isSchool: true },
    ],
  },
  {
    key: 'east',
    name: 'Route East — Ausa Road',
    code: 'RE02',
    area: 'Latur East',
    morningStartTime: '06:45',
    afternoonStartTime: '14:30',
    corridorMeters: 150,
    path: [
      { lat: 18.4165, lng: 76.5790 },
      { lat: 18.4140, lng: 76.5720 },
      { lat: 18.4112, lng: 76.5660 },
      { lat: 18.4088, lng: 76.5604 },
    ],
    stops: [
      { name: 'Ausa Road Junction', landmark: 'By the bus depot', lat: 18.4165, lng: 76.5790, morning: '06:45', afternoon: '15:15', radius: 120 },
      { name: 'Nanded Road', landmark: 'Near the water tank', lat: 18.4140, lng: 76.5720, morning: '06:58', afternoon: '15:02', radius: 100 },
      { name: 'Vivekanand Nagar', landmark: 'Outside the community hall', lat: 18.4112, lng: 76.5660, morning: '07:12', afternoon: '14:48', radius: 100 },
      { name: 'School Gate', landmark: 'Main entrance', lat: 18.4088, lng: 76.5604, morning: '07:35', afternoon: '14:30', radius: 80, isSchool: true },
    ],
  },
  {
    key: 'north',
    name: 'Route North — Barshi Road',
    code: 'RN03',
    area: 'Latur North',
    morningStartTime: '06:55',
    afternoonStartTime: '14:35',
    corridorMeters: 180,
    path: [
      { lat: 18.4290, lng: 76.5640 },
      { lat: 18.4230, lng: 76.5628 },
      { lat: 18.4160, lng: 76.5616 },
      { lat: 18.4088, lng: 76.5604 },
    ],
    stops: [
      { name: 'Barshi Road End', landmark: 'By the toll booth', lat: 18.4290, lng: 76.5640, morning: '06:55', afternoon: '15:08', radius: 140 },
      { name: 'MIDC Gate', landmark: 'Industrial estate entrance', lat: 18.4230, lng: 76.5628, morning: '07:06', afternoon: '14:57', radius: 110 },
      { name: 'Deep Jyoti Nagar', landmark: 'Near the temple', lat: 18.4160, lng: 76.5616, morning: '07:18', afternoon: '14:45', radius: 100 },
      { name: 'School Gate', landmark: 'Main entrance', lat: 18.4088, lng: 76.5604, morning: '07:38', afternoon: '14:35', radius: 80, isSchool: true },
    ],
  },
  {
    key: 'south',
    name: 'Route South — Harangul',
    code: 'RS04',
    area: 'Latur South',
    morningStartTime: '06:40',
    afternoonStartTime: '14:30',
    // Wider: this route runs on rural roads where GPS is less reliable.
    corridorMeters: 220,
    path: [
      { lat: 18.3880, lng: 76.5680 },
      { lat: 18.3940, lng: 76.5655 },
      { lat: 18.4010, lng: 76.5630 },
      { lat: 18.4088, lng: 76.5604 },
    ],
    stops: [
      { name: 'Harangul Phata', landmark: 'At the crossroads', lat: 18.3880, lng: 76.5680, morning: '06:40', afternoon: '15:20', radius: 150 },
      { name: 'Sai Nagar', landmark: 'Near the school ground', lat: 18.3940, lng: 76.5655, morning: '06:55', afternoon: '15:05', radius: 120 },
      { name: 'Renapur Naka', landmark: 'By the medical store', lat: 18.4010, lng: 76.5630, morning: '07:10', afternoon: '14:50', radius: 110 },
      { name: 'School Gate', landmark: 'Main entrance', lat: 18.4088, lng: 76.5604, morning: '07:35', afternoon: '14:30', radius: 80, isSchool: true },
    ],
  },
];

export const CLASSES = [
  { name: 'Nursery', level: -1, sections: ['A', 'B'] },
  { name: '1', level: 1, sections: ['A', 'B'] },
  { name: '2', level: 2, sections: ['A', 'B'] },
  { name: '5', level: 5, sections: ['A', 'B'] },
  { name: '8', level: 8, sections: ['A'] },
  { name: '10', level: 10, sections: ['A'] },
];

export const DRIVERS = [
  { firstName: 'Rahul', lastName: 'Patil', phone: '+91 90000 10001', contractor: 'abc', experienceYears: 12, email: 'rahul.patil@xyzschool.test' },
  { firstName: 'Sachin', lastName: 'Jadhav', phone: '+91 90000 10002', contractor: 'abc', experienceYears: 8 },
  { firstName: 'Imran', lastName: 'Shaikh', phone: '+91 90000 10003', contractor: 'abc', experienceYears: 15 },
  { firstName: 'Ganesh', lastName: 'More', phone: '+91 90000 10004', contractor: 'abc', experienceYears: 6 },
  { firstName: 'Dattatray', lastName: 'Kamble', phone: '+91 90000 10005', contractor: 'sharada', experienceYears: 20 },
  { firstName: 'Nitin', lastName: 'Chavan', phone: '+91 90000 10006', contractor: 'sharada', experienceYears: 9 },
  { firstName: 'Santosh', lastName: 'Gaikwad', phone: '+91 90000 10007', contractor: null, experienceYears: 11 },
  { firstName: 'Prakash', lastName: 'Sutar', phone: '+91 90000 10008', contractor: null, experienceYears: 4 },
  /*
   * The ninth driver crews the minivan alone, and holds the manifest on it.
   * Given a login because a one-person vehicle is a flow the demo has to be
   * able to show end to end, not a sentence in a document.
   */
  { firstName: 'Vikram', lastName: 'Salunkhe', phone: '+91 90000 10009', contractor: null, experienceYears: 7, email: 'vikram.salunkhe@xyzschool.test' },
];

export const CARETAKERS = [
  { firstName: 'Sneha', lastName: 'Jadhav', phone: '+91 90000 20001', contractor: 'abc', email: 'sneha.jadhav@xyzschool.test' },
  { firstName: 'Kavita', lastName: 'Deshmukh', phone: '+91 90000 20002', contractor: 'abc' },
  { firstName: 'Rekha', lastName: 'Pawar', phone: '+91 90000 20003', contractor: 'abc' },
  { firstName: 'Sunita', lastName: 'Bhosale', phone: '+91 90000 20004', contractor: 'abc' },
  { firstName: 'Mangala', lastName: 'Salunke', phone: '+91 90000 20005', contractor: 'sharada' },
  { firstName: 'Archana', lastName: 'Jagtap', phone: '+91 90000 20006', contractor: 'sharada' },
  { firstName: 'Vaishali', lastName: 'Lokhande', phone: '+91 90000 20007', contractor: null },
  { firstName: 'Shobha', lastName: 'Waghmare', phone: '+91 90000 20008', contractor: null },
];

/**
 * `classes` names the classes each teacher is responsible for. A teacher is
 * scoped to them — the demo is only honest if the teacher login lands on a
 * screen with something real on it, and if the *other* classes are visibly
 * absent.
 *
 * Sharma takes two so the class switcher has something to switch between.
 */
export const TEACHERS = [
  { title: 'Mrs', firstName: 'Meera', lastName: 'Sharma', email: 'sharma@xyzschool.test', classes: ['1', '2'] },
  { title: 'Mr', firstName: 'Anil', lastName: 'Kulkarni', email: 'kulkarni@xyzschool.test', classes: ['5'] },
  { title: 'Mrs', firstName: 'Pooja', lastName: 'Rane', email: 'rane@xyzschool.test', classes: ['8', '10'] },
];

/** Names drawn from the region, so the demo reads as a real school roll. */
export const FIRST_NAMES = [
  'Aarav', 'Anaya', 'Ishaan', 'Diya', 'Vihaan', 'Saanvi', 'Arjun', 'Myra',
  'Reyansh', 'Aadhya', 'Kabir', 'Anvi', 'Atharv', 'Riya', 'Shaurya', 'Pari',
  'Advik', 'Kiara', 'Veer', 'Ira', 'Rudra', 'Navya', 'Yash', 'Tara',
  'Om', 'Siya', 'Krish', 'Aarohi', 'Dev', 'Mishka',
];

export const SURNAMES = [
  'Deshpande', 'Patil', 'Kulkarni', 'Jadhav', 'Shinde', 'Pawar', 'More',
  'Kamble', 'Chavan', 'Gaikwad', 'Bhosale', 'Salunke', 'Jagtap', 'Lokhande',
  'Waghmare', 'Shaikh', 'Rane', 'Sutar', 'Nalawade', 'Thorat',
];

/**
 * The family from the brief: one parent, three children, three different buses.
 * Seeded explicitly because the multi-child case is the one most likely to be
 * got wrong and the least likely to appear by chance.
 */
export const FEATURED_PARENT = {
  email: 'deshpande@example.test',
  firstName: 'Anil',
  lastName: 'Deshpande',
  phone: '+91 90000 30001',
  children: [
    { firstName: 'Aarav', className: '5', section: 'A', routeKey: 'west' },
    { firstName: 'Anaya', className: '2', section: 'B', routeKey: 'north' },
    { firstName: 'Ishaan', className: 'Nursery', section: 'A', routeKey: 'east' },
  ],
};
