# Legacy Data Migration

## Source systems

Current product state is split among D1 control-plane/projection tables, Google Drive/Sheets content and assets, browser-local drafts, and immutable publication artifacts. Stable IDs and owner mappings differ by subsystem.

## Required tooling before cutover

- Export and inventory without mutation.
- Explicit identity/owner/project/site ID mapping; never auto-merge by email.
- Dry run with duplicate, referential integrity, missing-asset and conflict reports.
- Idempotent import log and post-import count/hash verification.
- Recovery/export procedure and a rollback path to original source.
- Owner approval before switching production reads/writes.

No production migration or remote schema application was performed in this pass.
