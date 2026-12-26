/**
 * How each kind of node in the organisation chart looks.
 *
 * Its own module rather than part of `OrgNode.jsx` so that the chart page can
 * build its legend from the same table the nodes are drawn from — a legend
 * assembled from a second copy of these colours is a legend that goes stale.
 *
 * Four classes per kind, and they are spelled out rather than composed from a
 * colour name, because Tailwind only emits the classes it can see written
 * down. `bg-${colour}-500` produces nothing.
 *
 *   solid  the icon chip: the colour at full strength, white glyph
 *   tint   the node's own background: the same hue, barely there
 *   accent the bar down its left edge, and the rail its children hang from
 *   pill   the count badge and the kind label
 *
 * Colour carries the level of the hierarchy, which is what lets someone find
 * the buses in a chart of two hundred rows without reading any of it. It is
 * never the only signal: every node also names its kind in words, so the
 * chart works in greyscale and for anyone who does not distinguish these hues.
 */
import {
  Building2,
  Bus as BusIcon,
  GraduationCap,
  Globe,
  Baby,
  Heart,
  Layers,
  MapPin,
  Route as RouteIcon,
  School as SchoolIcon,
  ShieldCheck,
  ShipWheel,
  Smartphone,
  Ticket,
  UserRound,
  Users,
  Warehouse,
} from 'lucide-react';

export const KIND = {
  PLATFORM: {
    label: 'Platform',
    icon: Globe,
    solid: 'bg-brand-600 text-white',
    tint: 'bg-brand-50 dark:bg-brand-900/30',
    accent: 'bg-brand-600',
    pill: 'bg-brand-100 text-brand-800 dark:bg-brand-900/60 dark:text-brand-200',
  },
  SCHOOL: {
    label: 'School',
    icon: SchoolIcon,
    solid: 'bg-chart-4 text-white',
    tint: 'bg-chart-4/8 dark:bg-chart-4/15',
    accent: 'bg-chart-4',
    pill: 'bg-chart-4/15 text-chart-4',
  },
  CONTRACTOR: {
    label: 'Contractor',
    icon: Building2,
    solid: 'bg-chart-6 text-white',
    tint: 'bg-chart-6/8 dark:bg-chart-6/15',
    accent: 'bg-chart-6',
    pill: 'bg-chart-6/15 text-chart-6',
  },
  OWN_FLEET: {
    label: 'School-owned',
    icon: Warehouse,
    solid: 'bg-chart-8 text-white',
    tint: 'bg-chart-8/8 dark:bg-chart-8/15',
    accent: 'bg-chart-8',
    pill: 'bg-chart-8/15 text-chart-8',
  },
  BUS: {
    label: 'Bus',
    icon: BusIcon,
    solid: 'bg-chart-1 text-white',
    tint: 'bg-chart-1/8 dark:bg-chart-1/15',
    accent: 'bg-chart-1',
    pill: 'bg-chart-1/15 text-chart-1',
  },
  DRIVER: {
    label: 'Driver',
    icon: ShipWheel,
    solid: 'bg-chart-3 text-white',
    tint: 'bg-chart-3/8 dark:bg-chart-3/15',
    accent: 'bg-chart-3',
    pill: 'bg-chart-3/15 text-chart-3',
  },
  CARETAKER: {
    label: 'Caretaker',
    icon: UserRound,
    solid: 'bg-chart-2 text-white',
    tint: 'bg-chart-2/8 dark:bg-chart-2/15',
    accent: 'bg-chart-2',
    pill: 'bg-chart-2/15 text-chart-2',
  },
  STUDENT_GROUP: {
    label: 'Students',
    icon: Users,
    solid: 'bg-chart-7 text-white',
    tint: 'bg-chart-7/8 dark:bg-chart-7/15',
    accent: 'bg-chart-7',
    pill: 'bg-chart-7/15 text-chart-7',
  },
  TEACHERS: {
    label: 'Teachers',
    icon: GraduationCap,
    solid: 'bg-chart-5 text-white',
    tint: 'bg-chart-5/8 dark:bg-chart-5/15',
    accent: 'bg-chart-5',
    pill: 'bg-chart-5/15 text-chart-5',
  },
  TEACHER: {
    label: 'Class teacher',
    icon: GraduationCap,
    solid: 'bg-chart-5 text-white',
    tint: 'bg-chart-5/8 dark:bg-chart-5/15',
    accent: 'bg-chart-5',
    pill: 'bg-chart-5/15 text-chart-5',
  },
  CLASS: {
    label: 'Class',
    icon: Users,
    solid: 'bg-chart-8 text-white',
    tint: 'bg-chart-8/8 dark:bg-chart-8/15',
    accent: 'bg-chart-8',
    pill: 'bg-chart-8/15 text-chart-8',
  },
  CLASSES: {
    label: 'Classes',
    icon: Layers,
    solid: 'bg-chart-8 text-white',
    tint: 'bg-chart-8/8 dark:bg-chart-8/15',
    accent: 'bg-chart-8',
    pill: 'bg-chart-8/15 text-chart-8',
  },
  SECTION: {
    label: 'Section',
    icon: Layers,
    solid: 'bg-chart-5 text-white',
    tint: 'bg-chart-5/8 dark:bg-chart-5/15',
    accent: 'bg-chart-5',
    pill: 'bg-chart-5/15 text-chart-5',
  },
  ADMINISTRATORS: {
    label: 'Administrators',
    icon: ShieldCheck,
    solid: 'bg-brand-600 text-white',
    tint: 'bg-brand-50 dark:bg-brand-900/30',
    accent: 'bg-brand-600',
    pill: 'bg-brand-100 text-brand-800 dark:bg-brand-900/60 dark:text-brand-200',
  },
  ADMIN_USER: {
    label: 'Administrator',
    icon: ShieldCheck,
    solid: 'bg-brand-600 text-white',
    tint: 'bg-brand-50 dark:bg-brand-900/30',
    accent: 'bg-brand-600',
    pill: 'bg-brand-100 text-brand-800 dark:bg-brand-900/60 dark:text-brand-200',
  },
  STUDENT: {
    label: 'Student',
    icon: Baby,
    solid: 'bg-chart-7 text-white',
    tint: 'bg-chart-7/8 dark:bg-chart-7/15',
    accent: 'bg-chart-7',
    pill: 'bg-chart-7/15 text-chart-7',
  },
  PARENT: {
    label: 'Parent',
    icon: Heart,
    solid: 'bg-chart-2 text-white',
    tint: 'bg-chart-2/8 dark:bg-chart-2/15',
    accent: 'bg-chart-2',
    pill: 'bg-chart-2/15 text-chart-2',
  },
  ASSIGNMENT: {
    label: 'Transport',
    icon: Ticket,
    solid: 'bg-chart-1 text-white',
    tint: 'bg-chart-1/8 dark:bg-chart-1/15',
    accent: 'bg-chart-1',
    pill: 'bg-chart-1/15 text-chart-1',
  },
  ROUTES: {
    label: 'Routes',
    icon: RouteIcon,
    solid: 'bg-chart-3 text-white',
    tint: 'bg-chart-3/8 dark:bg-chart-3/15',
    accent: 'bg-chart-3',
    pill: 'bg-chart-3/15 text-chart-3',
  },
  ROUTE: {
    label: 'Route',
    icon: RouteIcon,
    solid: 'bg-chart-3 text-white',
    tint: 'bg-chart-3/8 dark:bg-chart-3/15',
    accent: 'bg-chart-3',
    pill: 'bg-chart-3/15 text-chart-3',
  },
  STOP_GROUP: {
    label: 'Stops',
    icon: MapPin,
    solid: 'bg-chart-6 text-white',
    tint: 'bg-chart-6/8 dark:bg-chart-6/15',
    accent: 'bg-chart-6',
    pill: 'bg-chart-6/15 text-chart-6',
  },
  STOP: {
    label: 'Stop',
    icon: MapPin,
    solid: 'bg-chart-6 text-white',
    tint: 'bg-chart-6/8 dark:bg-chart-6/15',
    accent: 'bg-chart-6',
    pill: 'bg-chart-6/15 text-chart-6',
  },
  DEVICE_GROUP: {
    label: 'Devices',
    icon: Smartphone,
    solid: 'bg-chart-4 text-white',
    tint: 'bg-chart-4/8 dark:bg-chart-4/15',
    accent: 'bg-chart-4',
    pill: 'bg-chart-4/15 text-chart-4',
  },
  DEVICE: {
    label: 'Device',
    icon: Smartphone,
    solid: 'bg-chart-4 text-white',
    tint: 'bg-chart-4/8 dark:bg-chart-4/15',
    accent: 'bg-chart-4',
    pill: 'bg-chart-4/15 text-chart-4',
  },
};

const FALLBACK = {
  label: 'Node',
  icon: Users,
  solid: 'bg-gray-500 text-white',
  tint: 'bg-gray-50 dark:bg-gray-800/40',
  accent: 'bg-gray-400',
  pill: 'bg-gray-100 text-gray-600 dark:bg-gray-800 dark:text-gray-300',
};

export const styleFor = (kind) => KIND[kind] ?? FALLBACK;

export default KIND;
