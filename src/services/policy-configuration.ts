import {
  AuthorizationError,
  AuthorizedActor,
  ForgeInvocationContext,
} from '../domain/authorization';
import {
  StaffingPolicyConfiguration,
  validateStaffingPolicyConfiguration,
} from '../domain/models';
import { ResolverAuthorizationRequest } from './authorization';

export type PolicyAuthorizer = (
  context: ForgeInvocationContext,
  request: ResolverAuthorizationRequest,
) => Promise<AuthorizedActor>;

export interface PolicyAuditEvent {
  type: 'staffing-policy.changed';
  tenantId: string;
  siteId: string;
  policyId: string;
  policyRevision: number;
  actorAccountId: string;
  actorGrantRevision: number;
  occurredAt: string;
}

/**
 * The adapter must scope load to the supplied tenant/site and atomically commit
 * both the policy revision and its audit event. A last-write-wins store does not
 * satisfy this contract; do not claim concurrency safety until an adapter proves it.
 */
export interface PolicyConfigurationRepository {
  load(tenantId: string, siteId: string): Promise<unknown | null>;
  commitIfRevisionMatches(input: {
    tenantId: string;
    siteId: string;
    expectedRevision: number;
    configuration: StaffingPolicyConfiguration;
    auditEvent: PolicyAuditEvent;
  }): Promise<boolean>;
}

export type PolicyConfigurationErrorCode =
  | 'invalid-request'
  | 'review-required'
  | 'revision-conflict';

export class PolicyConfigurationError extends Error {
  constructor(
    readonly code: PolicyConfigurationErrorCode,
    readonly validationErrors: string[] = [],
  ) {
    super(code === 'revision-conflict'
      ? 'The staffing policy changed. Reload it before saving.'
      : code === 'review-required'
        ? 'Staffing policy is missing or requires HR review.'
        : 'Staffing policy request is invalid.');
    this.name = 'PolicyConfigurationError';
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function validatedStoredConfiguration(
  value: unknown,
  tenantId: string,
  siteId: string,
): StaffingPolicyConfiguration {
  const errors = validateStaffingPolicyConfiguration(value);
  if (errors.length || !isRecord(value) || value.tenantId !== tenantId || value.siteId !== siteId) {
    throw new PolicyConfigurationError('review-required', errors.length ? errors : ['Stored policy scope does not match the requested site.']);
  }
  return value as unknown as StaffingPolicyConfiguration;
}

/**
 * HR-only configuration boundary. Authorization is checked from trusted Forge
 * context before storage is read or written; UI-supplied identity is not accepted.
 * Leave decisions and overtime actions are deliberately outside this service.
 */
export function createPolicyConfigurationService(
  authorize: PolicyAuthorizer,
  repository: PolicyConfigurationRepository,
  now: () => string = () => new Date().toISOString(),
) {
  async function authorizeHr(
    context: ForgeInvocationContext,
    siteId: string,
  ): Promise<AuthorizedActor> {
    if (typeof siteId !== 'string' || !siteId.trim()) {
      throw new PolicyConfigurationError('invalid-request');
    }
    return authorize(context, {
      permission: 'manage-staffing-policy',
      target: { kind: 'site', siteId },
    });
  }

  return {
    async load(context: ForgeInvocationContext, siteId: string): Promise<StaffingPolicyConfiguration> {
      const actor = await authorizeHr(context, siteId);
      const stored = await repository.load(actor.tenantId, actor.siteId);
      if (stored === null) {
        throw new PolicyConfigurationError('review-required', ['Staffing policy has not been configured.']);
      }
      return validatedStoredConfiguration(stored, actor.tenantId, actor.siteId);
    },

    async save(
      context: ForgeInvocationContext,
      request: { siteId: string; expectedRevision: number; configuration: unknown },
    ): Promise<StaffingPolicyConfiguration> {
      if (!request || !Number.isInteger(request.expectedRevision) || request.expectedRevision < 0) {
        throw new PolicyConfigurationError('invalid-request');
      }

      const actor = await authorizeHr(context, request.siteId);
      const stored = await repository.load(actor.tenantId, actor.siteId);
      const current = stored === null
        ? null
        : validatedStoredConfiguration(stored, actor.tenantId, actor.siteId);
      const currentRevision = current?.revision ?? 0;
      if (currentRevision !== request.expectedRevision) {
        throw new PolicyConfigurationError('revision-conflict');
      }

      const nextRevision = currentRevision + 1;
      const candidate = isRecord(request.configuration)
        ? { ...request.configuration, revision: nextRevision }
        : request.configuration;
      const errors = validateStaffingPolicyConfiguration(candidate);
      if (errors.length || !isRecord(candidate) ||
          candidate.tenantId !== actor.tenantId || candidate.siteId !== actor.siteId) {
        throw new PolicyConfigurationError('review-required', errors.length ? errors : ['Configuration must match the authorized tenant and site.']);
      }
      const configuration = candidate as unknown as StaffingPolicyConfiguration;
      const timestamp = now();
      if (!Number.isFinite(Date.parse(timestamp))) {
        throw new PolicyConfigurationError('invalid-request');
      }
      const auditEvent: PolicyAuditEvent = {
        type: 'staffing-policy.changed',
        tenantId: actor.tenantId,
        siteId: actor.siteId,
        policyId: configuration.id,
        policyRevision: nextRevision,
        actorAccountId: actor.accountId,
        actorGrantRevision: actor.grantRevision,
        occurredAt: timestamp,
      };
      const committed = await repository.commitIfRevisionMatches({
        tenantId: actor.tenantId,
        siteId: actor.siteId,
        expectedRevision: currentRevision,
        configuration,
        auditEvent,
      });
      if (!committed) throw new PolicyConfigurationError('revision-conflict');
      return configuration;
    },
  };
}
