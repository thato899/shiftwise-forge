import {
  ActorGrant,
  AuthorizationError,
  AuthorizationRequest,
  AuthorizedActor,
  authorizeStaffingRequest,
  ForgeInvocationContext,
  resolveForgeIdentity,
  StaffingPermission,
} from '../domain/authorization';

export interface ResolverIdentity {
  accountId: string;
  tenantId: string;
}

/** Server-side directory; implementations must key lookup from this Forge-derived identity only. */
export interface ActorGrantRepository {
  findByIdentity(identity: ResolverIdentity): Promise<ActorGrant | null>;
}

/** Minimal server-loaded scope. Do not return sensitive profile fields to this service. */
export interface AuthorizationScope {
  tenantId: string;
  siteId: string;
  employeeId?: string;
}

/** Must resolve the selector only within the tenant supplied by the caller. */
export interface AuthorizationScopeRepository {
  findWithinTenant(tenantId: string, recordId: string): Promise<AuthorizationScope | null>;
}

export type ResolverAuthorizationTarget =
  | { kind: 'site'; siteId: string; employeeId?: string }
  | { kind: 'record'; recordId: string };

export interface ResolverAuthorizationRequest {
  permission: StaffingPermission;
  target: ResolverAuthorizationTarget;
}

/**
 * Compose trusted Forge identity, server-loaded grant, and server-loaded resource
 * scope before applying the role/site policy. Payload identity/role/tenant fields
 * are intentionally absent from the request contract.
 */
export function createResolverAuthorizer(
  grants: ActorGrantRepository,
  scopes: AuthorizationScopeRepository,
): (context: ForgeInvocationContext, request: ResolverAuthorizationRequest) => Promise<AuthorizedActor> {
  return async (context, request) => {
    if (!request || !request.target || typeof request.target !== 'object' ||
        (request.target.kind !== 'site' && request.target.kind !== 'record')) {
      throw new AuthorizationError('target-not-authorized');
    }
    if (request.target.kind === 'record' &&
        (typeof request.target.recordId !== 'string' || !request.target.recordId.trim())) {
      throw new AuthorizationError('target-not-authorized');
    }
    const identity = resolveForgeIdentity(context);
    const grant = await grants.findByIdentity(identity);

    let scope: AuthorizationScope;
    if (request.target.kind === 'site') {
      scope = { tenantId: identity.tenantId, siteId: request.target.siteId };
      if ('employeeId' in request.target) scope.employeeId = request.target.employeeId;
    } else {
      const loaded = await scopes.findWithinTenant(identity.tenantId, request.target.recordId);
      if (!loaded || loaded.tenantId !== identity.tenantId) {
        throw new AuthorizationError('target-not-authorized');
      }
      scope = loaded;
    }

    const authorizationRequest: AuthorizationRequest = {
      permission: request.permission,
      siteId: scope.siteId,
      resourceTenantId: scope.tenantId,
      ...(scope.employeeId ? { employeeId: scope.employeeId } : {}),
    };
    return authorizeStaffingRequest(context, grant, authorizationRequest);
  };
}
