# Data Provider Specification

## Contract

Application use cases should depend on provider-neutral operations for loading/saving site configuration, pages, themes, CMS, inbox, assets, publication manifests and versions. Provider selection is project-scoped and server-authoritative.

## Providers

- `byo_supabase`: planned; Worker gateway only, customer secret key encrypted at rest, strict organization/project authorization.
- `builly_cloud`: planned; same canonical schema/business logic, Builly-managed capacity and configurable quotas.
- `legacy_drive_sheets`: current compatibility provider for existing user data; retain until migration is verified.

## Security rules

- Never treat central Auth JWT as a customer-project JWT.
- Do not send server credentials to browser.
- Do not fetch arbitrary customer URLs; accept only HTTPS canonical Supabase project origins.
- No fallback from a failed BYO connection to Builly Cloud or legacy data.
- Both providers must pass the same use-case contract and isolation tests.

## Status

The existing services are not yet behind this provider abstraction. BYO connection UI, credentials registry, schema installation, Builly Cloud provisioning and provider parity remain not implemented.
