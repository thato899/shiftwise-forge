import { resolveForgeIdentity, type ForgeInvocationContext } from '../domain/authorization';
import type { ActorGrantRepository } from './authorization';

/** Return only the invoking account's own access summary. No payload identity is accepted. */
export function createMyAccessService(grants: ActorGrantRepository) {
  return async (context: ForgeInvocationContext) => {
    const identity = resolveForgeIdentity(context);
    const grant = await grants.findByIdentity(identity);
    return {
      configured: grant !== null,
      active: grant?.active === true,
      role: grant?.role ?? null,
      siteIds: grant?.siteIds ?? [],
      revision: grant?.revision ?? null,
    };
  };
}
