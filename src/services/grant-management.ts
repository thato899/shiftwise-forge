import {
  ActorGrant,
  AuthorizedActor,
  ForgeInvocationContext,
} from '../domain/authorization';
import type { ResolverAuthorizationRequest } from './authorization';

export type ManagedGrantRole = 'employee' | 'shift-manager' | 'auditor';

export interface GrantAccessAuditEvent {
  type: 'actor-grant.created' | 'actor-grant.revoked';
  tenantId: string;
  siteId: string;
  targetAccountId: string;
  role: ManagedGrantRole;
  actorAccountId: string;
  actorGrantRevision: number;
  grantRevision: number;
  occurredAt: string;
}

export interface GrantManagementRepository {
  /** Atomically creates a one-site grant and its append-only audit event. */
  createGrantWithAudit(input: {
    grant: ActorGrant;
    auditEvent: GrantAccessAuditEvent;
  }): Promise<boolean>;
  findByIdentity(identity: { tenantId: string; accountId: string }): Promise<ActorGrant | null>;
  revokeGrantWithAudit(input: {
    previous: ActorGrant;
    revoked: ActorGrant;
    auditEvent: GrantAccessAuditEvent;
  }): Promise<boolean>;
}

export interface EmployeeSiteDirectory {
  /** Resolve only a minimal existence/scope result; never return profile details. */
  existsWithinSite(tenantId: string, siteId: string, employeeId: string): Promise<boolean>;
}

export type GrantManagementAuthorizer = (
  context: ForgeInvocationContext,
  request: ResolverAuthorizationRequest,
) => Promise<AuthorizedActor>;

export type GrantManagementErrorCode =
  | 'invalid-request'
  | 'employee-not-found'
  | 'grant-already-exists'
  | 'grant-not-found'
  | 'revision-conflict';

export class GrantManagementError extends Error {
  constructor(readonly code: GrantManagementErrorCode) {
    super(code === 'employee-not-found'
      ? 'The employee was not found at the authorized site.'
      : code === 'grant-not-found'
        ? 'The target grant was not found at this site.'
      : code === 'revision-conflict'
        ? 'The target grant changed. Reload before revoking.'
      : code === 'grant-already-exists'
        ? 'This Jira account already has a Shiftwise grant.'
        : 'The access grant request is invalid.');
    this.name = 'GrantManagementError';
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function nonEmptyString(value: unknown): string | null {
  return typeof value === 'string' && value.trim().length > 0 ? value.trim() : null;
}

/**
 * HR can provision a new employee, manager or auditor at one authorized site.
 * The first HR admin is bootstrap-only: this service never accepts 'hr-admin'.
 * Revocation preserves a tombstone so an old grant cannot be reused.
 */
export function createGrantManagementService(
  authorize: GrantManagementAuthorizer,
  employees: EmployeeSiteDirectory,
  repository: GrantManagementRepository,
  now: () => string = () => new Date().toISOString(),
) {
  return {
    async revoke(context: ForgeInvocationContext, request: unknown): Promise<ActorGrant> {
      if (!isRecord(request) || !nonEmptyString(request.siteId) ||
          !nonEmptyString(request.targetAccountId) ||
          !Number.isInteger(request.expectedRevision) || (request.expectedRevision as number) < 1) {
        throw new GrantManagementError('invalid-request');
      }
      const actor = await authorize(context, {
        permission: 'manage-access-grants',
        target: { kind: 'site', siteId: request.siteId as string },
      });
      const accountId = request.targetAccountId as string;
      if (accountId === actor.accountId) throw new GrantManagementError('invalid-request');
      const previous = await repository.findByIdentity({ tenantId: actor.tenantId, accountId });
      if (!previous || previous.siteIds.length !== 1 || previous.siteIds[0] !== actor.siteId ||
          previous.role === 'hr-admin') throw new GrantManagementError('grant-not-found');
      if (previous.revision !== request.expectedRevision || !previous.active) {
        throw new GrantManagementError('revision-conflict');
      }
      const occurredAt = now();
      if (!Number.isFinite(Date.parse(occurredAt))) throw new GrantManagementError('invalid-request');
      const revoked: ActorGrant = { ...previous, active: false, revision: previous.revision + 1 };
      const auditEvent: GrantAccessAuditEvent = {
        type: 'actor-grant.revoked', tenantId: actor.tenantId, siteId: actor.siteId,
        targetAccountId: accountId, role: previous.role as ManagedGrantRole,
        actorAccountId: actor.accountId, actorGrantRevision: actor.grantRevision,
        grantRevision: revoked.revision, occurredAt,
      };
      if (!await repository.revokeGrantWithAudit({ previous, revoked, auditEvent })) {
        throw new GrantManagementError('revision-conflict');
      }
      return revoked;
    },

    async create(context: ForgeInvocationContext, request: unknown): Promise<ActorGrant> {
      if (!isRecord(request)) throw new GrantManagementError('invalid-request');
      const siteId = nonEmptyString(request.siteId);
      const targetAccountId = nonEmptyString(request.targetAccountId);
      const role = request.role;
      const employeeId = nonEmptyString(request.employeeId);
      const allowedRoles: readonly ManagedGrantRole[] = ['employee', 'shift-manager', 'auditor'];

      if (!siteId || !targetAccountId || targetAccountId.length > 255 ||
          /[\u0000-\u001f\u007f]/.test(targetAccountId) ||
          !allowedRoles.includes(role as ManagedGrantRole) ||
          (role === 'employee' && !employeeId) ||
          (role !== 'employee' && request.employeeId !== undefined)) {
        throw new GrantManagementError('invalid-request');
      }

      const actor = await authorize(context, {
        permission: 'manage-access-grants',
        target: { kind: 'site', siteId },
      });
      if (targetAccountId === actor.accountId) {
        throw new GrantManagementError('invalid-request');
      }
      if (role === 'employee' &&
          !await employees.existsWithinSite(actor.tenantId, actor.siteId, employeeId!)) {
        throw new GrantManagementError('employee-not-found');
      }

      const occurredAt = now();
      if (!Number.isFinite(Date.parse(occurredAt))) {
        throw new GrantManagementError('invalid-request');
      }

      const grant: ActorGrant = {
        tenantId: actor.tenantId,
        accountId: targetAccountId,
        role: role as ManagedGrantRole,
        siteIds: [actor.siteId],
        ...(role === 'employee' ? { employeeId: employeeId! } : {}),
        active: true,
        revision: 1,
      };
      const auditEvent: GrantAccessAuditEvent = {
        type: 'actor-grant.created',
        tenantId: actor.tenantId,
        siteId: actor.siteId,
        targetAccountId,
        role: role as ManagedGrantRole,
        actorAccountId: actor.accountId,
        actorGrantRevision: actor.grantRevision,
        grantRevision: grant.revision,
        occurredAt,
      };
      const created = await repository.createGrantWithAudit({ grant, auditEvent });
      if (!created) throw new GrantManagementError('grant-already-exists');
      return grant;
    },
  };
}
