# Publishing Architecture

## Existing mechanisms

Source includes publication routes, immutable runtime snapshots, releases, operation journal/idempotency, repair/recovery paths and rollback-related code. Public runtime routes do not require Builder login.

## Required target

Publication must be a bounded job lifecycle (`queued → validating → collecting_data → generating_artifacts → uploading → committing → published`) with explicit failure state and durable operation identity. Operations must be idempotent, concurrency-protected and recoverable; only committed immutable manifests become visible to public runtime.

## Status

`ownerPublish.ts` still performs a large amount of work in one Worker invocation. No evidence yet that the current production subrequest-budget error is resolved. Do not increase limits or claim resolution without request-count/load tests. Job queue, progress endpoint and bounded recovery remain incomplete.
