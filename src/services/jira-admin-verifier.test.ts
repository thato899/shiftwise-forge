const requestJira = jest.fn();
const asUser = jest.fn(() => ({ requestJira }));

jest.mock('@forge/api', () => ({
  __esModule: true,
  default: { asUser },
  route: (parts: TemplateStringsArray) => parts.join(''),
}));

import { ForgeInvocationContext } from '../domain/authorization';
import { jiraAdministerVerifier } from './jira-admin-verifier';

const context: ForgeInvocationContext = { accountId: 'synthetic-admin', cloudId: 'synthetic-tenant' };

describe('Jira Administer permission verifier', () => {
  beforeEach(() => {
    requestJira.mockReset();
    asUser.mockClear();
  });

  it('checks only the invoking account and requests only the required global permission', async () => {
    requestJira.mockResolvedValue({
      ok: true,
      json: async () => ({ permissions: { ADMINISTER: { havePermission: true } } }),
    });

    await expect(jiraAdministerVerifier.hasAdministerJira(context)).resolves.toBe(true);
    expect(asUser).toHaveBeenCalledTimes(1);
    expect(asUser).toHaveBeenCalledWith('synthetic-admin');
    expect(requestJira).toHaveBeenCalledWith(
      '/rest/api/3/mypermissions?permissions=ADMINISTER',
      { headers: { Accept: 'application/json' } },
    );
  });

  it('denies a valid response when the invoking account lacks the permission', async () => {
    requestJira.mockResolvedValue({
      ok: true,
      json: async () => ({ permissions: { ADMINISTER: { havePermission: false } } }),
    });
    await expect(jiraAdministerVerifier.hasAdministerJira(context)).resolves.toBe(false);
  });

  it('fails closed for missing permission data, non-success responses and Jira errors', async () => {
    requestJira.mockResolvedValueOnce({ ok: true, json: async () => ({ permissions: {} }) });
    requestJira.mockResolvedValueOnce({ ok: false, json: async () => ({ permissions: { ADMINISTER: { havePermission: true } } }) });
    requestJira.mockRejectedValueOnce(new Error('synthetic Jira API outage'));

    await expect(jiraAdministerVerifier.hasAdministerJira(context)).resolves.toBe(false);
    await expect(jiraAdministerVerifier.hasAdministerJira(context)).resolves.toBe(false);
    await expect(jiraAdministerVerifier.hasAdministerJira(context)).resolves.toBe(false);
  });

  it('does not call Jira when Forge context has no valid account identity', async () => {
    await expect(jiraAdministerVerifier.hasAdministerJira({ cloudId: 'synthetic-tenant' }))
      .resolves.toBe(false);
    await expect(jiraAdministerVerifier.hasAdministerJira({ accountId: ' ' }))
      .resolves.toBe(false);
    expect(asUser).not.toHaveBeenCalled();
  });
});
