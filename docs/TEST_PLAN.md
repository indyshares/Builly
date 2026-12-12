# Test Plan

## Current verified

- Frontend TypeScript check, Worker TypeScript check and Vite build.
- Route parser and builder URL tests for canonical/legacy organization/project routes.
- Backup-code tests for verified user binding, ten-code generation/hash-only persistence, password reset reservation/finalization, malformed input and IP rate limits.
- Existing console/module tests remain in the full suite.

## Required before Builly 2.0 cutover

Supabase migration/RLS integration tests; cross-user/org/project denial; actual Auth Admin recovery against a non-production Supabase project; provider parity/no-fallback tests; BYO SSRF tests; concurrent/idempotent publication and bounded subrequest tests; Gumroad refund/dispute/outage tests; end-to-end auth and account recovery; migration dry-run validation; secret scan.

Never use production credentials in tests.
