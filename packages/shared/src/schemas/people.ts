import { z } from 'zod';
import {
  EMPLOYMENT_STATUSES,
  EMPLOYMENT_TYPES,
  INVITATION_STATUSES,
  type EmploymentStatus,
  type EmploymentType,
  type InvitationStatus,
  type MembershipStatus,
} from '../enums';
import { isPermissionKey, type PermissionKey } from '../permissions';
import type { MemberRef } from '../types';
import { emailSchema } from './auth';
import { listQuerySchema, moneySchema, optionalDate, optionalText } from './common';

const optionalUuid = z
  .union([z.uuid(), z.literal(''), z.null()])
  .optional()
  .transform((v) => (v === '' ? null : v));

// ───────────── Employees ─────────────

export const EMPLOYEE_SORT_FIELDS = ['name', 'email', 'joinedAt', 'employeeCode', 'lastActiveAt'] as const;

export const employeeListQuerySchema = listQuerySchema.extend({
  departmentId: z.uuid().optional(),
  roleId: z.uuid().optional(),
  status: z.enum(['ACTIVE', 'SUSPENDED']).optional(),
});
export type EmployeeListQuery = z.output<typeof employeeListQuerySchema>;

export const updateEmployeeSchema = z
  .object({
    employeeCode: optionalText(30),
    departmentId: optionalUuid,
    branchId: optionalUuid,
    designation: optionalText(100),
    employmentType: z.enum(EMPLOYMENT_TYPES),
    employmentStatus: z.enum(EMPLOYMENT_STATUSES),
    joiningDate: optionalDate,
    exitDate: optionalDate,
    phone: optionalText(30),
    skills: z.array(z.string().trim().min(1).max(40)).max(50),
    experienceYears: z
      .union([z.coerce.number().min(0).max(80), z.literal(''), z.null()])
      .transform((v) => (v === '' ? null : v)),
    reportingManagerId: optionalUuid,
    costRatePerHour: z.union([moneySchema, z.literal(''), z.null()]).transform((v) => (v === '' ? null : v)),
    billableRatePerHour: z.union([moneySchema, z.literal(''), z.null()]).transform((v) => (v === '' ? null : v)),
    weeklyCapacityHours: z.coerce.number().min(0).max(168),
    roleId: z.uuid(),
  })
  .partial()
  .refine((v) => !v.joiningDate || !v.exitDate || v.exitDate >= v.joiningDate, {
    path: ['exitDate'],
    message: 'Exit date cannot be before the joining date',
  });
export type UpdateEmployeeInput = z.input<typeof updateEmployeeSchema>;
export type UpdateEmployee = z.output<typeof updateEmployeeSchema>;

export const deactivateEmployeeSchema = z.object({
  employmentStatus: z.enum(EMPLOYMENT_STATUSES).optional(),
  exitDate: optionalDate,
});
export type DeactivateEmployeeInput = z.input<typeof deactivateEmployeeSchema>;

export interface RoleRef {
  id: string;
  key: string;
  name: string;
}

export interface EmployeeDto {
  membershipId: string;
  userId: string;
  name: string;
  email: string;
  avatarUrl: string | null;
  role: RoleRef;
  isOwner: boolean;
  status: MembershipStatus;
  employeeCode: string | null;
  designation: string | null;
  department: { id: string; name: string } | null;
  employmentType: EmploymentType;
  employmentStatus: EmploymentStatus;
  joiningDate: string | null;
  joinedAt: string;
  lastActiveAt: string | null;
}

export interface EmployeeOptionDto {
  membershipId: string;
  name: string;
  email: string;
  avatarUrl: string | null;
  designation: string | null;
}

export interface WorkloadDto {
  membershipId: string;
  openTasks: number;
  overdueTasks: number;
  completedLast30Days: number;
  activeProjects: { id: string; code: string; name: string; role: 'MANAGER' | 'LEAD' | 'MEMBER' | 'VIEWER' }[];
  estimatedOpenHours: number;
  unestimatedOpenTasks: number;
  weeklyCapacityHours: number;
  /** Estimated open hours as a percentage of one week's capacity (null when capacity is 0). */
  utilizationPercent: number | null;
  note: string;
}

export interface EmployeeDetailDto extends EmployeeDto {
  phone: string | null;
  branch: { id: string; name: string } | null;
  exitDate: string | null;
  skills: string[];
  experienceYears: number | null;
  reportingManager: MemberRef | null;
  costRatePerHour: string | null;
  billableRatePerHour: string | null;
  /** False when the viewer may not see rates (both rate fields are then null). */
  ratesVisible: boolean;
  weeklyCapacityHours: number;
  workload: WorkloadDto;
}

// ───────────── Invitations ─────────────

export const createInvitationSchema = z.object({
  email: emailSchema,
  roleId: z.uuid('Select a role'),
  departmentId: optionalUuid,
  designation: optionalText(100),
});
export type CreateInvitationInput = z.input<typeof createInvitationSchema>;

export const invitationListQuerySchema = z.object({
  status: z.enum(INVITATION_STATUSES).optional(),
});

export interface InvitationDto {
  id: string;
  email: string;
  role: RoleRef;
  department: { id: string; name: string } | null;
  designation: string | null;
  invitedBy: MemberRef | null;
  status: InvitationStatus;
  expiresAt: string;
  acceptedAt: string | null;
  createdAt: string;
}

export interface CreateInvitationResponse {
  invitation: InvitationDto;
  inviteUrl: string;
  /** False when SMTP isn't configured — share `inviteUrl` directly. */
  emailSent: boolean;
}

export interface InvitationLookupDto {
  email: string;
  tenantName: string;
  roleName: string;
  invitedByName: string | null;
  expiresAt: string;
  userExists: boolean;
}

// ───────────── Roles ─────────────

const permissionsSchema = z
  .array(z.string())
  .max(200)
  .refine((keys) => keys.every(isPermissionKey), { message: 'Unknown permission' })
  .transform((keys) => [...new Set(keys)] as PermissionKey[]);

export const roleSchema = z.object({
  name: z.string().trim().min(2, 'Name is too short').max(60),
  description: optionalText(300),
  permissions: permissionsSchema.default([]),
});
export type RoleInput = z.input<typeof roleSchema>;

export const updateRoleSchema = z
  .object({
    name: z.string().trim().min(2, 'Name is too short').max(60),
    description: optionalText(300),
    permissions: permissionsSchema,
  })
  .partial();
export type UpdateRoleInput = z.input<typeof updateRoleSchema>;

export interface RoleDto {
  id: string;
  key: string;
  name: string;
  description: string | null;
  isSystem: boolean;
  /** Owner role cannot be edited (owners always hold every permission). */
  isLocked: boolean;
  permissions: PermissionKey[];
  memberCount: number;
  pendingInvitations: number;
}
