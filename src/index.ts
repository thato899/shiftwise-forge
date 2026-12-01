import Resolver from '@forge/resolver';
import { evaluateCoverage } from './domain/coverage';
import { engineMaintenanceFixture } from './domain/coverage.fixtures';
import { createForgeActorGrantRepository } from './services/forge-actor-grant-repository';
import { createForgePolicyConfigurationRepository } from './services/forge-policy-repository';
import { createPolicySiteScopeRepository } from './services/forge-policy-scope';
import { createResolverAuthorizer } from './services/authorization';
import { createPolicyConfigurationService } from './services/policy-configuration';
import { createMyAccessService } from './services/my-access';
import { createPolicyResolverHandlers } from './services/policy-resolver-handlers';

const resolver = new Resolver();
const grants = createForgeActorGrantRepository();
const policies = createForgePolicyConfigurationRepository();
const authorize = createResolverAuthorizer(grants, createPolicySiteScopeRepository(policies));
const loadOwnAccess = createMyAccessService(grants);
const policyService = createPolicyConfigurationService(authorize, policies);
const policyHandlers = createPolicyResolverHandlers(policyService);

resolver.define('getMyAccess', async ({ context }) => loadOwnAccess(context));
resolver.define('loadStaffingPolicy', async ({ context, payload }) => policyHandlers.load(context, payload));
resolver.define('saveStaffingPolicy', async ({ context, payload }) => policyHandlers.save(context, payload));

resolver.define('getDashboard', async () => {
  const evaluation = evaluateCoverage(engineMaintenanceFixture);
  return {
    product: 'Shiftwise',
    mode: 'synthetic-demo',
    staffing: {
      post: evaluation.posts[0].name,
      minimum: evaluation.posts[0].minimum,
      assignedQualified: evaluation.posts[0].assignedWorkerIds.length,
      deficit: evaluation.posts[0].deficit,
      critical: evaluation.posts[0].critical,
      feasible: evaluation.feasible,
    },
    nextStep: 'Coverage evaluation is active for synthetic data. Leave decisions and overtime assignment are not yet enabled.',
  };
});

export const handler = resolver.getDefinitions();
