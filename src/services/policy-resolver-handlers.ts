import type { ForgeInvocationContext } from '../domain/authorization';
import type { StaffingPolicyConfiguration } from '../domain/models';
import { PolicyConfigurationError } from './policy-configuration';

export interface PolicyActions {
  load(context: ForgeInvocationContext, siteId: string): Promise<StaffingPolicyConfiguration>;
  save(
    context: ForgeInvocationContext,
    request: { siteId: string; expectedRevision: number; configuration: unknown },
  ): Promise<StaffingPolicyConfiguration>;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** The resolver forwards trusted Forge context and parses selectors from untrusted payload. */
export function createPolicyResolverHandlers(policy: PolicyActions) {
  return {
    load(context: ForgeInvocationContext, payload: unknown) {
      const siteId = isRecord(payload) && typeof payload.siteId === 'string' ? payload.siteId : '';
      return policy.load(context, siteId);
    },
    save(context: ForgeInvocationContext, payload: unknown) {
      if (!isRecord(payload) || typeof payload.siteId !== 'string' ||
          !Number.isInteger(payload.expectedRevision) || (payload.expectedRevision as number) < 0) {
        throw new PolicyConfigurationError('invalid-request');
      }
      return policy.save(context, {
        siteId: payload.siteId,
        expectedRevision: payload.expectedRevision as number,
        configuration: payload.configuration,
      });
    },
  };
}
