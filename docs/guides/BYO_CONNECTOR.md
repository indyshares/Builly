# BYO HTTPS Connector (SQLite / PostgreSQL)

Builly connects to a customer-hosted server through a small HTTPS connector contract. Builly never opens a raw socket to SQLite or PostgreSQL, and the Worker refuses private/local endpoints to avoid SSRF. Deploy the connector on a public HTTPS host (or behind a trusted HTTPS tunnel) and keep the database itself private.

Supported databases are **SQLite and PostgreSQL only**. The connector chooses its own driver; Builly only sees the JSON contract.

## Authentication

Every request carries a gateway token:

- `byo_connector`: `Authorization: Bearer <token>`
- `byo_cloudflare`: `X-Builly-Gateway-Token: Bearer <token>`

Use a long random token, compare it in constant time, and never accept the token in a query string.

## Endpoints

### `GET /health`

Response:

```json
{ "ok": true, "provider": "connector", "database": "sqlite", "version": "1" }
```

For a Cloudflare Worker backend use `"provider": "cloudflare"` and `"database": "d1"` or `"postgres"`. Builly rejects a mismatched provider.

### `GET /v1/documents?project_id=...&collection=...[&resource_id=...]`

Response:

```json
{
  "documents": [
    {
      "projectId": "prj_...",
      "collection": "cms",
      "resourceId": "posts",
      "revision": 4,
      "updatedAt": "2026-12-13T00:00:00.000Z",
      "payload": {}
    }
  ]
}
```

A single-resource read may return `{ "document": { ... } }` or `{ "document": null }`.

### `PUT /v1/documents`

Headers: `Content-Type: application/json`, bearer token, `If-Match: <revision>` (or `*` for create/replace without a precondition).

Body is a document object as above. On success return `{ "document": <saved document with incremented revision> }`. If `If-Match` does not equal the stored revision, return `409` with the current document.

### `DELETE /v1/documents?project_id=...&collection=...&resource_id=...`

Success: `{ "deleted": true }`. Deleting a connection in Builly does **not** call this endpoint; project data is never deleted by disconnecting.

## Store schema

```sql
CREATE TABLE IF NOT EXISTS builly_project_documents (
  project_id TEXT NOT NULL,
  collection TEXT NOT NULL,
  resource_id TEXT NOT NULL,
  revision INTEGER NOT NULL DEFAULT 1,
  updated_at TEXT NOT NULL,
  payload_json TEXT NOT NULL,
  PRIMARY KEY (project_id, collection, resource_id)
);
```

For PostgreSQL use `JSONB` for `payload_json` and `BIGINT` for `revision`.

## Reference implementation sketch (Node + SQLite)

```js
// Only illustrative; add TLS termination, rate limiting and constant-time token comparison.
import { betterSqlite3 } from './db.js'; // your own configured driver
const db = betterSqlite3(process.env.DATABASE_FILE);

const expected = process.env.BUILLY_CONNECTOR_TOKEN;
function authorized(req) {
  const header = req.headers.authorization || '';
  return header === `Bearer ${expected}`;
}

// GET /health, GET /v1/documents, PUT /v1/documents, DELETE /v1/documents
// Upsert with: revision = excluded.revision, payload_json = excluded.payload_json
// Enforce If-Match against the stored revision and return 409 on mismatch.
```

A PostgreSQL connector uses the same routes with `INSERT ... ON CONFLICT (project_id, collection, resource_id) DO UPDATE`.

## Connect in Builly

Open a project → **Database setup** → **Connect your own server (SQLite/PostgreSQL)** or **Connect your Cloudflare Worker**. Enter the HTTPS endpoint, choose `sqlite` or `postgres`, provide the gateway token, and save. Builly tests `/health` before activating the connection.
