# Changelog

## Unreleased

- Added Supabase-first sign-in/sign-up wiring and Worker access-token verification.
- Added account recovery-code issuance/rotation, one-time password recovery, security page and download flow.
- Added canonical `/org/:orgId/pj/:projectId/...` route generation while retaining legacy route parsing.
- Added architecture/refactor audit, implementation plan and explicit incomplete-feature documentation.
- Added additive Supabase and D1 backup-code rate-limit migrations; migrations are not applied to remote production.
