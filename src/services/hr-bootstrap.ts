import {
  ActorGrant,
  ForgeInvocationContext,
  resolveForgeIdentity,
} from '../domain/authorization';
import type { AuthorizationScopeRepository } from './authorization';

export interface JiraAdministerVerifier {
  hasAdministerJira(context: ForgeInvocationContext): Promise<boolean>;
}

export interface InitialHrGrantRepository {
  bootstrapFirstHrAdmin(input: {
    tenantId: string;
    accountId: string;
    siteId: string;
    occurredAt: string;
  }): Promise<boolean>;
}

export type HrBootstrapErrorCode =
  | 'invalid-request'
  | 'admin-permission-required'
  | 'site-not-found'
  | 'already-bootstrapped';

export class HrBootstrapError extends Error {
  constructor(readonly code: HrBootstrapErrorCode) {
    super(code === 'admin-permission-required'
      ? 'Jira administration permission is required to bootstrap the first HR administrator.'
      : code === 'already-bootstrapped'
        ? 'The first HR administrator has already been configured for this Jira site.'
        : code === 'site-not-found'
          ? 'The selected site was not found in this Jira tenant.'
          : 'The HR bootstrap request is invalid.');
    this.name = 'HrBootstrapError';
  }
}

/**
 * One-time, self-only first-admin bootstrap. The Jira global permission check
 * is authoritative; payloads cannot choose another account, role or tenant.
 */
export function createHrBootstrapService(
  verifyJiraAdmin: JiraAdministerVerifier,
  sites: Pick<AuthorizationScopeRepository, 'findSiteWithinTenant'>,
  grants: InitialHrGrantRepository,
  now: () => string = () => new Date().toISOString(),
) {
  return {
    async bootstrap(context: ForgeInvocationContext, request: { siteId: string }): Promise<ActorGrant> {
      const identity = resolveForgeIdentity(context);
      if (!request || typeof request.siteId !== 'string' || !request.siteId.trim()) {
        throw new HrBootstrapError('invalid-request');
      }
      if (!await verifyJiraAdmin.hasAdministerJira(context)) {
        throw new HrBootstrapError('admin-permission-required');
      }

      const site = await sites.findSiteWithinTenant(identity.tenantId, request.siteId.trim());
      if (!site || site.tenantId !== identity.tenantId || site.siteId !== request.siteId.trim()) {
        throw new HrBootstrapError('site-not-found');
      }
      const occurredAt = now();
      if (!Number.isFinite(Date.parse(occurredAt))) throw new HrBootstrapError('invalid-request');

      const created = await grants.bootstrapFirstHrAdmin({
        ...identity,
        siteId: site.siteId,
        occurredAt,
      });
      if (!created) throw new HrBootstrapError('already-bootstrapped');
      return {
        ...identity,
        role: 'hr-admin',
        siteIds: [site.siteId],
        active: true,
        revision: 1,
      };
    },
  };
}
