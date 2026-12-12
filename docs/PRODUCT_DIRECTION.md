# Builly 2.0 Product Direction

## Direction

Builly is an open-source visual website builder with two planned website-data ownership models: BYO Supabase (free) and Builly Cloud (paid). Central Builly Supabase Auth/control-plane identity is separate from a user's selected website-data project. Google Drive/Sheets are optional integrations/legacy sources, not the target canonical database.

Initial Builly Cloud beta price targets are THB 59 monthly / THB 649 yearly. They are not purchase verification, an unlimited-resource promise, or a production SLA. Quotas and infrastructure capacity must be configurable.

## Current product status

The existing Builder and many console modules work, but the target provider split, RLS control plane, managed provisioning, billing and publishing jobs are still in progress. See [REFACTOR_AUDIT.md](REFACTOR_AUDIT.md) and [REFACTOR_IMPLEMENTATION_PLAN.md](REFACTOR_IMPLEMENTATION_PLAN.md).

## Product principles

- Preserve useful features and user content.
- Never silently fall back between BYO and managed providers.
- Keep public published runtime independent of Builder login.
- Do not claim unlimited usage or invent operational metrics.
- Keep Google Workspace optional and separate from sign-in.
- Make migration additive, verifiable and reversible.
