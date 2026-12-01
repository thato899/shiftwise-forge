import { resolveForgeIdentity, type ActorGrant, type ForgeInvocationContext } from '../domain/authorization';
import type { JiraAdministerVerifier } from './hr-bootstrap';

export interface FirstSiteRepository {
  bootstrapFirstSite(input: {
    tenantId: string; accountId: string; siteId: string; occurredAt: string;
  }): Promise<boolean>;
}

export class FirstSiteError extends Error {
  constructor(readonly code: 'invalid-request' | 'admin-permission-required' | 'already-bootstrapped') {
    super(code === 'admin-permission-required'
      ? 'Jira administration permission is required.'
      : code === 'already-bootstrapped'
        ? 'This Jira tenant has already been configured.'
        : 'The first-site request is invalid.');
    this.name = 'FirstSiteError';
  }
}

/** Jira ADMINISTER can establish one site and a self-only HR grant atomically. */
export function createFirstSiteBootstrapService(
  verifier: JiraAdministerVerifier,
  repository: FirstSiteRepository,
  now: () => string = () => new Date().toISOString(),
) {
  return {
    async bootstrap(context: ForgeInvocationContext, request: unknown): Promise<ActorGrant> {
      const identity = resolveForgeIdentity(context);
      if (!request || typeof request !== 'object' || Array.isArray(request) ||
          Object.keys(request).some(key => key !== 'siteId')) throw new FirstSiteError('invalid-request');
      const siteId = (request as Record<string, unknown>).siteId;
      if (typeof siteId !== 'string' || !/^[a-zA-Z0-9][a-zA-Z0-9_-]{0,63}$/.test(siteId)) {
        throw new FirstSiteError('invalid-request');
      }
      if (!await verifier.hasAdministerJira(context)) throw new FirstSiteError('admin-permission-required');
      const occurredAt = now();
      if (!Number.isFinite(Date.parse(occurredAt))) throw new FirstSiteError('invalid-request');
      const created = await repository.bootstrapFirstSite({ ...identity, siteId, occurredAt });
      if (!created) throw new FirstSiteError('already-bootstrapped');
      return { ...identity, role: 'hr-admin', siteIds: [siteId], active: true, revision: 1 };
    },
  };
}
