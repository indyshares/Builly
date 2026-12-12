# Routing Specification

## Canonical target

- `/org/:organizationId`
- `/org/:organizationId/projects`
- `/org/:organizationId/settings`
- `/org/:organizationId/members`
- `/org/:organizationId/billing`
- `/org/:organizationId/pj/:projectId`
- `/org/:organizationId/pj/:projectId/{builder|pages|themes|cms|inbox|assets|publishing|versions|domains|settings}`

IDs are stable immutable IDs, never display names. Protected route resolution is not authorization: every Worker operation independently validates membership and role.

## Implemented in this pass

`buildConsoleUrl` and `buildBuilderUrl` now create canonical `/org/.../pj/...` paths. Route parsing accepts canonical URLs and existing `/console/orgs/.../projects/...`, `/orgs/...`, and `/projects/...` legacy links.

## Remaining

`/projects` currently maps to the legacy console and does not express organization membership. Canonical member/settings/billing/data routes and legacy URL replace/redirect behavior still need implementation. Keep deep links and refresh tests for all supported paths.
