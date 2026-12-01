import type { AuthorizationScopeRepository } from './authorization';
import type { PolicyConfigurationRepository } from './policy-configuration';

/** Existing HR-reviewed policy is the authority for a configured site. */
export function createPolicySiteScopeRepository(
  policies: PolicyConfigurationRepository,
): AuthorizationScopeRepository {
  return {
    async findSiteWithinTenant(tenantId, siteId) {
      if (!tenantId || !siteId || siteId === '*') return null;
      const policy = await policies.load(tenantId, siteId);
      if (!policy || policy.tenantId !== tenantId || policy.siteId !== siteId ||
          policy.site?.id !== siteId || policy.site?.tenantId !== tenantId ||
          !policy.site.active) return null;
      return { tenantId, siteId };
    },
    async findWithinTenant() {
      // No record directory is connected yet. Record selectors must fail closed.
      return null;
    },
  };
}
