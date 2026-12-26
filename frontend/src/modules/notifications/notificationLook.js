/**
 * How a notification looks, in one place.
 *
 * The bell, the notification centre and the parent inbox all render the same
 * rows. They used to be one screen, so the icon table lived inside it; now
 * that three things draw them, a second copy of this table is a guarantee
 * that one of them will eventually disagree about what a boarding looks like.
 */
import {
  AlertTriangle,
  Bell,
  BellOff,
  Bus as BusIcon,
  CalendarDays,
  LogIn,
  LogOut,
  Megaphone,
  PartyPopper,
  Siren,
  UserX,
} from 'lucide-react';

const EVENT_ICONS = {
  STUDENT_BOARDED: LogIn,
  STUDENT_OFFBOARDED: LogOut,
  STUDENT_ABSENT: UserX,
  BUS_APPROACHING_STOP: BusIcon,
  TRIP_STARTED: BusIcon,
  TRIP_COMPLETED: BusIcon,
  TRIP_DELAYED: AlertTriangle,
  ROUTE_DEVIATION: AlertTriangle,
  BUS_BREAKDOWN: AlertTriangle,
  REPLACEMENT_BUS: BusIcon,
  EMERGENCY_RAISED: Siren,
  RECONCILIATION_ALERT: Siren,
  GPS_SIGNAL_LOST: BellOff,
  ANNOUNCEMENT: Megaphone,
};

export const notificationIcon = (event) => EVENT_ICONS[event] ?? Bell;

/** The circle behind the glyph. Carries urgency, not the kind of event. */
export const PRIORITY_CHIP = {
  LOW: 'bg-gray-100 text-gray-500 dark:bg-gray-700 dark:text-gray-400',
  NORMAL: 'bg-gray-100 text-gray-500 dark:bg-gray-700 dark:text-gray-400',
  HIGH: 'bg-status-warn-bg text-status-warn',
  CRITICAL: 'bg-status-danger-bg text-status-danger',
};

export const PRIORITY_TONE = { LOW: 'idle', NORMAL: 'info', HIGH: 'warn', CRITICAL: 'danger' };

/** The four streams a notification can belong to, as a person would name them. */
export const CATEGORY_LABEL = {
  TRANSPORT: 'Transport',
  SAFETY: 'Safety',
  SCHOOL: 'From the school',
  ACCOUNT: 'Account',
};

const KIND_ICONS = {
  GENERAL: Megaphone,
  EVENT: PartyPopper,
  HOLIDAY: CalendarDays,
  TRANSPORT: BusIcon,
  URGENT: Siren,
};

export const announcementIcon = (kind) => KIND_ICONS[kind] ?? Megaphone;

export const ANNOUNCEMENT_KIND_LABEL = {
  GENERAL: 'Notice',
  EVENT: 'Event',
  HOLIDAY: 'Holiday',
  TRANSPORT: 'Transport',
  URGENT: 'Urgent',
};

export const ANNOUNCEMENT_KIND_TONE = {
  GENERAL: 'idle',
  EVENT: 'info',
  HOLIDAY: 'ok',
  TRANSPORT: 'info',
  URGENT: 'danger',
};
