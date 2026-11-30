import api, { route } from '@forge/api';
import { ForgeInvocationContext } from '../domain/authorization';
import { JiraAdministerVerifier } from './hr-bootstrap';

interface JiraPermissionResponse {
  permissions?: {
    ADMINISTER?: { havePermission?: unknown };
  };
}

/** Checks the invoking Jira account's global Administer Jira permission. */
export const jiraAdministerVerifier: JiraAdministerVerifier = {
  async hasAdministerJira(context: ForgeInvocationContext): Promise<boolean> {
    if (typeof context?.accountId !== 'string' || !context.accountId.trim()) return false;
    try {
      const response = await api.asUser(context.accountId).requestJira(
        route`/rest/api/3/mypermissions?permissions=ADMINISTER`,
        { headers: { Accept: 'application/json' } },
      );
      if (!response.ok) return false;
      const body = await response.json() as JiraPermissionResponse;
      return body?.permissions?.ADMINISTER?.havePermission === true;
    } catch {
      // Permission-service failures must never grant bootstrap authority.
      return false;
    }
  },
};
