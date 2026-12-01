# Status — 1 December 2026 (SAST)

Phase: domain and server-boundary implementation. Forge app registration/site installation remains blocked; work continues on synthetic, independently testable domain and authorization slices.

## Latest increment — ticket #2 first-site bootstrap
Added bootstrapFirstSite resolver and a Forge KVS site registry. The resolver derives tenant/account from Forge context and requires the invoking Jira user's ADMINISTER permission. One conditional transaction creates the first site, a self-only HR grant and immutable tenant bootstrap marker; competing requests cannot create a second initial site. The authorizer now checks sites against the tenant-scoped registry, allowing an HR-reviewed policy to be saved at revision 1 after bootstrap. Synthetic tests cover successful site/grant authorization, denied or spoofed requests, cross-tenant lookup and competing bootstrap writes. CI run #95 passed docs, clean root/UI installs, lint, typecheck, all 76 tests across 14 suites and UI build. Forge lint failed only because the manifest lacks a registered app ID. A registered app and Jira test site remain necessary to verify the Jira permission and Forge transaction live.

## Previous increment — ticket #2 protected HR policy update
The Forge resolver now exposes saveStaffingPolicy for an existing active, configured site. A narrow payload handler accepts only a site selector, expected revision and untrusted policy bundle; the service derives actor/tenant from Forge context, requires the HR grant, validates the full HR-reviewed policy, and conditionally stores policy plus audit. Synthetic boundary tests cover spoofed identity fields and malformed revisions; existing service tests cover unauthorized roles, cross-site policies and stale edits. Initial site creation, HR bootstrap wiring, UI and live Jira verification remain open. CI run #93 passed docs, clean root/UI installs, lint, typecheck, all 73 tests across 13 suites and UI build. Forge lint failed only because manifest.yml lacks a registered app ID. The save resolver has not been exercised on a Jira site.

## Previous increment — ticket #2 protected policy read
The Forge resolver now exposes getMyAccess (caller-only role/site/revision summary) and loadStaffingPolicy (HR-only read of an existing HR-reviewed site policy). Both derive identity from Forge context. A policy-backed site scope reader verifies an existing active site inside the Forge tenant; record selectors fail closed until a record directory exists. Synthetic tests exercise HR access, manager denial, cross-tenant and missing-policy denial, and missing Forge identity. This does not expose policy save or HR bootstrap; a site registration path, protected mutation resolvers and live Jira verification remain open. CI run #90 passed docs, clean dependency installs and lint, then failed TypeScript because the new scope reader treated a repository's unknown result as a typed policy. The follow-up validates the complete policy before using it. CI run #91 passed docs, clean installs, lint, typecheck, all 70 tests across 12 suites and UI build. Forge lint failed only because the manifest lacks a registered app ID. Live Jira verification remains pending.

## Previous increment — ticket #2 audited grant revocation
HR can revoke an active non-HR grant at its authorized site after supplying the current revision. The repository writes an inactive tombstone and a revision-keyed audit event in one conditional transaction, so stale competing revocations fail. Inactive records remain readable to the server for auditing but are denied by the authorization policy. Synthetic tests cover revocation, stale repeat, cross-site scope and blocked HR self-revocation. CI run #88 passed docs, clean installs, lint, typecheck, all 67 tests across 11 suites and UI build. Forge lint failed because the manifest has no registered app ID; protected Forge resolver wiring and live Jira verification remain open.

## Previous increment — ticket #2 HR grant provisioning
Added an HR-authorized grant creation service for new employee, shift-manager and auditor accounts. The service derives the actor from Forge context, verifies the target site through the server-side authorizer, checks employee IDs against the authorized tenant/site before linking them, rejects self-grants and HR-admin delegation, and writes each new one-site grant with an append-only audit event in a conditional Custom Entity Store transaction. Synthetic tests cover role boundaries, tenant/site scoping, employee link validation, denial before directory access, and concurrent duplicate grants.

This adds no grant update/revoke path and does not expose a resolver. HR provisioning is not yet connected to UI or src/index.ts; the Jira permission check and KVS transaction still require live verification after app registration. CI run #85 passed documentation, clean installs and lint, then failed typecheck (TS2367: a redundant hr-admin comparison against an already restricted grant role). Follow-up CI run #86 passed docs, clean root/UI installs, lint, typecheck, all 65 tests across 11 suites and UI build. Forge lint failed only because manifest.yml has no registered app ID. The follow-up commit removes that comparison and strengthens runtime consistency checks; Jira-site behavior remains unverified.

## Latest increment — ticket #2 first-HR bootstrap boundary
Added a Jira-backed bootstrap gate using the current invoking account's `ADMINISTER` permission from `GET /rest/api/3/mypermissions?permissions=ADMINISTER`, with the least-privilege `read:permission:jira` Forge scope. The service derives tenant/account only from Forge context, verifies the chosen site through a tenant-constrained reader, and creates a site-scoped HR-admin grant only for that same account. A conditional transaction stores the grant and immutable first-bootstrap marker together, allowing only one bootstrap per tenant. Synthetic tests cover the denied-admin path, cross-tenant site result, grant reload, malformed/missing context, and competing first-bootstrap writes.

Local checks on the branch pass: lint, typecheck, all 60 tests across ten suites, production UI build, and `git diff --check`. The verifier tests require an explicit `ADMINISTER: true` response and deny missing/malformed permission data, non-success responses, API errors, and missing Forge account identity. GitHub Actions run #83 passed docs, clean root/UI installs, lint, typecheck, all 60 tests across ten suites, and the production UI build. Forge lint failed only because the manifest has no registered app ID. This bootstrap service and repository are not yet wired to a Forge resolver, and the Jira permission API has not been exercised on a registered site. It only establishes the first HR administrator; manager/employee grant administration and HR UI remain open. This does not claim installability or production authorization.

## Latest increment — ticket #2 Forge policy storage adapter
Added `@forge/kvs` 2.1.3 and declared `shiftwise-policy` and `shiftwise-audit` custom entities in the Forge manifest. The production repository adapter derives a SHA-256 key from tenant/site, verifies stored row scope/revision, and uses a conditional Custom Entity Store transaction to commit a policy revision with its append-only audit event. Initial saves require a missing revision; updates require the expected current revision. Added synthetic adapter tests for atomic config/audit write, concurrent update conflict, storage error propagation and tampered tenant scope.

GitHub Actions run #76 passed documentation checks, clean root/UI installs, lint, typecheck, all 51 tests across eight suites, and the production UI build. Forge lint failed only because the manifest has no registered app ID. A live Jira-site transaction test remains pending registration. The adapter is not yet wired into `src/index.ts`, and HR grant bootstrap/UI remain open.

## Latest increment — ticket #2 authorized policy save and reload
Added `createPolicyConfigurationService`, which requires the existing server-side `manage-staffing-policy` authorizer before any storage read/write. It validates the complete configuration, scopes all storage calls with the authorized tenant/site, assigns the next revision server-side, rejects stale expected revisions and creates an audit event using the authorized actor and grant revision. The repository contract requires an atomic policy-plus-audit compare-and-commit.

Synthetic repository tests cover authorized save/reload, missing-policy review state, denial before storage reads for managers, malformed/cross-site configuration, stale revisions, compare-and-commit races and audit actor attribution. CI run #74 passed docs, clean root/UI installs, lint, typecheck, all 47 tests across seven suites and UI build. Forge lint failed only because the manifest lacks a registered app ID.

The service is not wired into Forge resolvers and the repository contract only has an in-memory test implementation; no production KVS save/reload or concurrency safety is claimed.

## Previous increment — ticket #2 fail-closed HR policy validation
Added runtime validators that accept untrusted `unknown` input for sites, post rules, working-time policy and the full versioned `StaffingPolicyConfiguration` bundle. The bundle validator checks valid IANA timezone, explicit criticality/minima/skills/eligible grades, unique skill/post IDs, skill references, matching tenant/site IDs, and HR review of working-time policy. Missing or malformed configuration returns explicit errors for human review instead of permissive defaults. Added synthetic tests for valid config, null/malformed input, empty policy, invalid timezone, unresolved skill, cross-site policy and unreviewed hours.

This is validation before persistence/use only; it does not add an HR UI, persistent save/reload, or production authorization.

## Previous increment — ticket #2 resolver authorization boundary
Added an injected resolver-authorizer service. It derives account and tenant only from Forge context, loads the matching grant from a repository, loads site and record tenant/site/employee scope through tenant-constrained readers, and rejects malformed or cross-tenant selectors before applying role/site permissions. Added synthetic tests for identity spoofing, grant absence, cross-tenant records, cross-site access, role capability and employee self-service.

Expanded employee profile validation for untrusted payloads, including unique site/skill/post IDs, valid credential dates and verifiers, credential-to-skill consistency, and rejection of salary/compensation fields. Valid credentials without an expiry remain supported.

Production authorization/persistence are still absent: no Forge KVS adapter, HR grant bootstrap, protected resolver wiring in `src/index.ts`, or authorized configuration save/reload exists. GitHub Actions run #69 for this increment passed required documentation checks, clean root and UI installs, lint, typecheck, all 42 tests across six suites, and the UI build. Forge lint failed only because manifest.yml lacks a registered app ID (“Register your app by running forge register”). All fixtures are synthetic; no personal employee data is used.

## Other open slices
- Draft PR #12 (ticket #4) adds revision/request-bound leave previews and decision guards. Latest CI run #55 passed docs, installs, lint, typecheck, 31 tests and UI build; Forge lint fails because no registered app ID exists.
- Draft PR #13 (ticket #5) corrects rolling-hour accounting and tests overtime candidate eligibility. Latest CI run #54 passed docs, installs, lint, typecheck, 32 tests and UI build; Forge lint fails for the same registration requirement.
- Draft PR #10/#11 provide reproducible build checks and the pure role/site authorization policy. These remain unmerged.

# Status — 27 November 2026 (SAST)

Phase: domain implementation and build-gate hardening. The repository has a Forge Jira global-page scaffold, synthetic dashboard, coverage, leave and overtime domain helpers, tests and security/product documentation.

## Latest increment — ticket #3
Replaced the incorrect worker-keyed matching behavior with a bounded search over distinct post slots. A worker can now cover multiple qualified posts in non-overlapping windows but cannot cover overlapping slots; the solver keeps the largest feasible assignment and reports per-post deficits. Duplicate worker/post IDs and invalid windows fail explicitly. Search is capped at 100,000 nodes and throws a manager-review error if that cap is reached.

Added tests for flexible-worker reassignment, overlapping capacity, non-overlapping shifts, deficits, exclusions and duplicate IDs. These tests now run successfully with the reproducible dependency installs added in ticket #1.

## Latest increment — ticket #1 build foundation
Added reproducible root and UI lockfiles, ESLint 9 flat configuration, Jest TypeScript transform configuration, and Jest globals in the TypeScript check. Updated Forge CLI to v16 so lint can run non-interactively and disabled CLI analytics explicitly in CI. Corrected an overtime test that incorrectly claimed a pure transition function could detect concurrent writes; atomic cross-record assignment remains a service/storage requirement.

Local checks on Node 24/npm 11 are listed in the run report; lockfile clean installs were also verified with npm 10. The full check sequence passes through production UI build. Forge lint reaches the actual manifest validation and fails because manifest.yml has no registered app ID. Registration requires a real Atlassian developer/Jira site and must not be fabricated.

GitHub Actions PR run #43 confirmed the docs job, both clean installs, lint, typecheck, all 20 tests, and production UI build pass on CI. The app job then fails only at Forge lint with: “Invalid app details in the manifest.yml file. Register your app by running forge register.”

The most recent run for draft PR #10 (#44) repeated that result: docs and all app steps through build passed; Forge lint stopped only because the manifest has no registered app ID. Draft PR #11 (ticket #2, stacked on #10) CI run #46 also passed docs, both clean installs, lint, typecheck, all 27 tests and UI build; it stopped at Forge lint for that same registration requirement.

## Latest increment — ticket #2 authorization policy
Added a pure authorization contract that derives account and tenant from Forge resolver context, validates an active server-loaded grant, checks the loaded record tenant and explicit site grant, then applies separate permissions for employee self-service, manager operations, HR policy/profile changes and redacted audit reads. Employees must match the grant's linked employee ID. Wildcard site grants are rejected. Synthetic tests cover missing/forged context, cross-tenant records, unauthorized sites, self-service boundaries, role privileges and invalid grants.

This helper is not yet connected to Forge storage or the resolver. It is not production access control; the HR grant bootstrap, persistent lookup, resolver enforcement and protected UI remain open work in #2. The ticket #2 branch is stacked on draft PR #10 so it inherits the lockfiles and executable CI checks; it does not change main.

Local validation on this increment passes lint, typecheck, the production UI build and 27 tests across five suites, including seven authorization tests. Forge lint and Jira installation remain blocked by the missing registered app ID.

## CI changes
CI requires both package lockfiles and runs clean installs, lint, typecheck, tests, production UI build and Forge lint. Missing lockfiles fail explicitly. Forge CLI runs with analytics disabled and non-interactive mode; the real app ID registration remains the lint/install blocker.

## Remaining blockers and work
- Forge app ID is not registered, app cannot yet install.
- Both lockfiles now exist and pass clean-install checks. A successful Forge lint/CI run remains blocked by app registration and ID.
- Forge storage, trusted tenant/site authorization wiring, HR grant bootstrap/configuration UI and persisted leave/overtime flows are not implemented. The new authorization module is currently a tested domain policy only.
- Cross-offer atomic slot claiming and Jira coverage issue creation are outstanding.
- Clean Jira-site installation, judge link, public demo and Devpost submission remain pending.

Next: implement a Forge-backed grant repository and HR-controlled bootstrap, wire the authorizer into resolver entry points, then validate profile/policy save and reload. Thato still needs to register the Forge app and add its generated ID before Forge lint and clean-site installation can pass.

## Gates
| Gate | State |
| --- | --- |
| Forge manifest and Jira module | Scaffold exists; app registration and Forge validation pending |
| App build, tests, Forge lint | Local lint/typecheck/tests/build pass; Forge lint pending registered app ID |
| Real install and end-to-end flow | Pending |
| Judge install link and instructions | Pending |
| Public YouTube demo under five minutes | Pending |
| Devpost entry before 22 Dec 2026, 12:00 PT (22:00 SAST) | Pending |

Do not represent the app as fully functional or installable yet.
