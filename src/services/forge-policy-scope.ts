import type { AuthorizationScopeRepository } from './authorization';
import type { PolicyConfigurationRepository } from './policy-configuration';
import { validateStaffingPolicyConfiguration, type StaffingPolicyConfiguration } from '../domain/models';

/** Existing HR-reviewed policy is the authority for a configured site. */
export function createPolicySiteScopeRepository(
  policies: PolicyConfigurationRepository,
): AuthorizationScopeRepository {
  return {
    async findSiteWithinTenant(tenantId, siteId) {
      if (!tenantId || !siteId || siteId === '*') return null;
      const policy = await policies.load(tenantId, siteId);
      if (validateStaffingPolicyConfiguration(policy).length) return null;
      const verified = policy as StaffingPolicyConfiguration;
      if (verified.tenantId !== tenantId || verified.siteId !== siteId ||
          verified.site.id !== siteId || verified.site.tenantId !== tenantId ||
          !verified.site.active) return null;
      return { tenantId, siteId };
    },
    async findWithinTenant() {
      // No record directory is connected yet. Record selectors must fail closed.
      return null;
    },
  };
}
