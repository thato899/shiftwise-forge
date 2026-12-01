# Architecture decisions

## 001 — Forge with Jira first
Date: 25 November 2026. Codegeist requires Forge and an Atlassian integration. Jira provides a concrete operational exception record while Forge provides the workflow. First prove an installable module before expanding to bonus integrations.

## 002 — Deterministic coverage and human approval
Date: 25 November 2026. Allocation is a hard constraint problem, evaluated with an actual feasible assignment. AI suggestions cannot change policy outcomes. Overtime offers and leave decisions require authorized manager actions and employee acceptance where relevant.

## 003 — Configurable pay-grade mobility
Date: 25 November 2026. Skills and current credentials establish competency; HR-defined eligibility rules govern cross-post movement. Compensation is restricted data and excluded from employee-facing screens and Jira issues.

## 2026-11-27 — Reproducible test and Forge CLI checks

- Pin the complete root and UI dependency graph in npm lockfiles; CI uses clean installs rather than skipping app checks.
- Keep ESLint 9 on its flat configuration and configure Jest with ts-jest so lint, typecheck and tests execute against the TypeScript source.
- Run Forge CLI lint non-interactively with analytics disabled in CI. App registration is an external prerequisite; no placeholder app ID is permitted.
- The overtime lifecycle helpers enforce revision equality against the supplied record, but concurrent assignment prevention requires atomic storage and is not claimed by these pure functions.

## 2026-11-27 — Trusted context and explicit site grants

- Derive account and tenant identity only from the Forge resolver context (`accountId`, `cloudId`). Treat payload IDs as selectors, never as proof of identity or authorization.
- Model roles as explicit server-side grants with tenant, account, allowed site IDs, optional employee self-link, active state and revision. Do not use a wildcard site grant.
- Keep employee self-service, manager decisions, HR policy/profile changes and redacted auditor history as separate permissions.
- The pure authorization policy is a tested contract only. Do not expose protected flows until a server-side grant repository and resolver enforcement are connected.


## 2026-11-29 — Load authorization scope from server-side repositories

- Resolver authorization loads the actor grant using only `accountId` and `cloudId` from Forge invocation context.
- Existing record operations resolve tenant/site/employee scope with a reader constrained to the Forge tenant; payload-supplied identity, role and resource tenant fields are never used as authority.
- Keep persistence behind repository interfaces so tests can exercise the authorization boundary without real HR data. The Forge storage adapter and resolver registration remain separate implementation work; do not claim enforcement until wired.


## 2026-11-30 — Validate complete HR policy payloads before use

- Treat resolver/UI configuration as untrusted `unknown`; TypeScript interfaces alone do not validate runtime input.
- Validate the site, post minima/criticality, explicit skills and grades, credentials requirements, timezone, and HR-reviewed working-time policy as one tenant/site-consistent bundle.
- Missing, malformed, cross-site or unresolved references return review-required errors; consumers must not fall back to permissive defaults.
- Keep persistence and resolver wiring as separate work; passing a validator does not prove authorization or durable save/reload.


## 2026-11-30 — HR policy save requires revision and audit together

- HR configuration load/save first requires the server-side `manage-staffing-policy` authorization from Forge invocation context; client-supplied roles and tenant IDs are not accepted.
- The service assigns the next policy revision and asks the repository to compare the expected current revision while committing the policy and audit event atomically.
- The compare-and-commit contract is tested with a synthetic in-memory repository. No Forge persistence adapter exists yet; storage implementation must demonstrate atomicity before concurrent edits can be called safe.


## 2026-11-30 — Persist HR policy and its audit in a conditional transaction

- Use Forge Custom Entity Store through pinned `@forge/kvs` for tenant/site-scoped policy persistence. The scope key is a SHA-256 digest; stored rows are checked against the authorized tenant and site before use.
- Commit the policy row and append-only audit record together in one conditional transaction. First save requires no existing revision; updates require the expected current revision. A stale concurrent writer is rejected rather than overwriting the accepted policy.
- This adapter persists policy only. Grant provisioning, resolver wiring, HR UI, and a live Jira-site test remain required before production use.

## 2026-11-30 — Bootstrap the first HR administrator through Jira permission

- Require the invoking Jira account's `ADMINISTER` global permission before creating the first application HR-admin grant. Verify it using the current-user Jira permissions endpoint and the `read:permission:jira` scope.
- Grant only the same account that Forge supplies in invocation context; do not accept an account ID or role from the request payload. Resolve the requested site within the Forge tenant.
- Atomically create the site-scoped grant and an immutable per-tenant first-bootstrap marker with conditional writes. This provides a one-time initial trust anchor; later manager/employee grant management requires a separate HR-authorized audited flow.
- Keep resolver wiring and live Jira verification as explicit release gates. Jira global administration is an app bootstrap authority, not a claim that the user is HR by employment status.


## 2026-12-01 — Restrict HR grant provisioning to new site-scoped accounts

- Only an authorized HR admin may provision a new employee, shift-manager or auditor grant for a site in their own server-verified scope.
- Keep a grant bound to one site in this increment; do not let a payload grant additional site IDs or create another HR admin.
- Validate employee links against a tenant/site-scoped directory before storing the account-to-employee association.
- Commit a grant and append-only access audit event in one conditional transaction. Existing grants are conflicts; transfer, update and revocation require separate audited workflows.
- Keep the service unwired until protected Forge resolver integration is complete and live tested.
