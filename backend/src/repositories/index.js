/**
 * Repositories.
 *
 * One per collection, each declaring which fields may be sorted and searched.
 * Those allowlists are security-relevant, not cosmetic: an unchecked sort field
 * lets a caller order by something they cannot read and infer its values.
 */
import { tenantRepository } from './tenantRepository.js';
import {
  Contractor,
  Bus,
  BusDevice,
  Driver,
  Caretaker,
  Teacher,
  SchoolClass,
  Student,
  Route,
  RouteStop,
  TransportAssignment,
  User,
} from '../models/index.js';

export const contractorRepo = tenantRepository(Contractor, {
  sortable: ['name', 'createdAt', 'contractEndsOn'],
  searchable: ['name', 'contactPerson', 'email'],
  resourceName: 'Contractor',
});

export const busRepo = tenantRepository(Bus, {
  sortable: ['fleetNumber', 'registrationNumber', 'capacity', 'status', 'createdAt'],
  searchable: ['fleetNumber', 'registrationNumber', 'make', 'model'],
  resourceName: 'Bus',
});

export const deviceRepo = tenantRepository(BusDevice, {
  sortable: ['lastSeenAt', 'createdAt', 'label'],
  searchable: ['label', 'deviceId'],
  resourceName: 'Device',
});

export const driverRepo = tenantRepository(Driver, {
  sortable: ['lastName', 'firstName', 'createdAt', 'licenceExpiresOn'],
  searchable: ['firstName', 'lastName', 'phone', 'employeeCode'],
  resourceName: 'Driver',
});

export const caretakerRepo = tenantRepository(Caretaker, {
  sortable: ['lastName', 'firstName', 'createdAt'],
  searchable: ['firstName', 'lastName', 'phone', 'employeeCode'],
  resourceName: 'Caretaker',
});

export const teacherRepo = tenantRepository(Teacher, {
  sortable: ['lastName', 'firstName', 'createdAt'],
  searchable: ['firstName', 'lastName', 'email', 'employeeCode'],
  resourceName: 'Teacher',
});

export const classRepo = tenantRepository(SchoolClass, {
  sortable: ['level', 'name', 'createdAt'],
  searchable: ['name'],
  resourceName: 'Class',
});

/**
 * Students are searched by name and admission number only. Date of birth,
 * medical notes and the photo are `select: false` on the model and are not
 * searchable here — a search that matched them would leak them through timing
 * and result counts.
 */
export const studentRepo = tenantRepository(Student, {
  sortable: ['lastName', 'firstName', 'admissionNumber', 'createdAt'],
  searchable: ['firstName', 'lastName', 'admissionNumber'],
  resourceName: 'Student',
});

export const routeRepo = tenantRepository(Route, {
  sortable: ['name', 'code', 'createdAt'],
  searchable: ['name', 'code', 'area'],
  resourceName: 'Route',
});

export const stopRepo = tenantRepository(RouteStop, {
  sortable: ['sequence', 'name', 'createdAt'],
  searchable: ['name', 'landmark'],
  resourceName: 'Stop',
});

export const assignmentRepo = tenantRepository(TransportAssignment, {
  sortable: ['effectiveFrom', 'effectiveTo', 'createdAt'],
  searchable: [],
  resourceName: 'Transport assignment',
});

export const userRepo = tenantRepository(User, {
  sortable: ['lastName', 'firstName', 'email', 'role', 'createdAt'],
  searchable: ['firstName', 'lastName', 'email'],
  resourceName: 'User',
});

export { TenantRepository, tenantRepository } from './tenantRepository.js';
