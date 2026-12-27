/**
 * Public identifiers (ADR-017).
 *
 * MongoDB ObjectIds never appear in URLs or API payloads. They leak insertion
 * order and invite enumeration; a student record is not something to make
 * guessable. Every externally-addressable resource carries a `publicId` instead:
 *
 *   BUS-7F3K9Q    STU-8M2XT4    TRIP-20261002-0007
 *
 * This is defence in depth, not authorization. Tenant scoping and relationship
 * checks still run on every request — an unguessable ID that leaked would still
 * be refused.
 */
import { customAlphabet } from 'nanoid';

/**
 * Crockford-style alphabet: no I, L, O, U or 0/1. These IDs get read aloud over
 * the phone by school office staff and written on paper by drivers, so the
 * characters people confuse are simply not in the set.
 */
const ALPHABET = '23456789ABCDEFGHJKMNPQRSTVWXYZ';
const generate = customAlphabet(ALPHABET, 6);
const generateLong = customAlphabet(ALPHABET, 10);

export const PREFIX = Object.freeze({
  SCHOOL: 'SCH',
  USER: 'USR',
  CONTRACTOR: 'CON',
  BUS: 'BUS',
  DEVICE: 'DEV',
  DRIVER: 'DRV',
  CARETAKER: 'CRT',
  TEACHER: 'TCH',
  CLASS: 'CLS',
  STUDENT: 'STU',
  PARENT: 'PAR',
  ROUTE: 'RTE',
  STOP: 'STP',
  ASSIGNMENT: 'ASG',
  TRIP: 'TRP',
  INCIDENT: 'INC',
  EMERGENCY: 'EMG',
  DEVIATION: 'DEV-R',
  COMPLAINT: 'CMP',
  NOTIFICATION: 'NTF',
  ANNOUNCEMENT: 'ANN',
  TIMETABLE: 'TTB',
  EVENT: 'EVT',
  HOLIDAY: 'HOL',
  FILE: 'FIL',
  CREW_MESSAGE: 'CMS',
  PACKAGE: 'PKG',
  SUBSCRIPTION: 'SUB',
  QUOTATION: 'QTN',
  INVOICE: 'INV',
  SUBSCRIPTION_REQUEST: 'REQ',
  PAYMENT: 'PAY',
  BROADCAST: 'BRC',
  ERROR: 'ERR',
  ASK: 'ASK',
});

/** e.g. publicId(PREFIX.BUS) -> 'BUS-7F3K9Q' */
export const publicId = (prefix, size = 6) =>
  `${prefix}-${size > 6 ? generateLong() : generate()}`;

/**
 * Trips are identified by service date plus a daily sequence, because that is
 * how operations staff talk about them: "TRIP-20261002-0007".
 */
export const tripPublicId = (serviceDate, sequence) => {
  const d = serviceDate instanceof Date ? serviceDate : new Date(serviceDate);
  const ymd = [
    d.getUTCFullYear(),
    String(d.getUTCMonth() + 1).padStart(2, '0'),
    String(d.getUTCDate()).padStart(2, '0'),
  ].join('');
  return `TRIP-${ymd}-${String(sequence).padStart(4, '0')}`;
};

/** Correlation IDs tie a request to every log line and error it produced. */
export const correlationId = () => `req_${generateLong()}${generate()}`.toLowerCase();

/** Human-quotable reference for a persisted error, shown in support UIs. */
export const errorReference = () => `${PREFIX.ERROR}-${generateLong()}`;

const PUBLIC_ID_RE = /^[A-Z]{3,5}(-[A-Z])?-[0-9A-Z]{4,12}(-\d{4})?$/;

export const looksLikePublicId = (value) =>
  typeof value === 'string' && PUBLIC_ID_RE.test(value);

export default publicId;
