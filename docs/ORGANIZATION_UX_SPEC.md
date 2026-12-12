# Organization Console UX

## Current

`ConsolePage` already has an organization selector, organization create/rename/archive actions, project list/create flow and management affordances. The layout is a functional console but not the full proposed switcher/overview/members/billing design.

## Target shell

- Top-left organization switcher: icon, name, plan, searchable list, all organizations and new organization.
- Organization navigation: Overview, Projects, Members, Settings and Billing/Plan. Only enabled real routes are interactive.
- Overview shows actual project/member/usage/entitlement values; unknown metrics are omitted, never fabricated.
- Projects supports search, status, sort and grid/list where backed by real fields.
- Empty/loading/error/access-denied states have clear recovery actions.
- Persist current organization selection only after membership validation.

## Current gaps

Members/invitations, billing/entitlements, real quota usage and polished switcher search are not complete. Current list contains a hardcoded organization/project quota limit in `ConsolePage`; it must move to server-provided entitlement configuration before shipping.
