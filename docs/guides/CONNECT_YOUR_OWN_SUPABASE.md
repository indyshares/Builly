# Connect Your Own Supabase

## Important status

BYO website-data connections are **not implemented yet**. Do not paste a customer project secret key into Builly or expect the current Builder to write its website data to a new Supabase project. Current website data remains in the existing legacy storage paths. This guide records the intended setup so users are not misled.

## When BYO setup is released

1. Open [supabase.com](https://supabase.com), sign in and create an Organization.
2. Choose **New project**, name it, set a strong database password and save it privately, select a region near your users, then wait for provisioning.
3. In the project dashboard, open **Connect** or **Project Settings → API Keys** to locate Project URL and Publishable key.
4. Builly will validate the HTTPS Supabase project URL and install only namespaced Builly schema/migrations without overwriting existing tables.
5. The selected production architecture uses a Worker data gateway. A customer Secret key may be required for privileged gateway access; if so, Builly will explain its RLS-bypass power, encrypt it at rest, never return it and use strict Worker-side membership checks. A Publishable key alone is not treated as authorization.
6. Test schema, RLS and Storage setup before creating the first site or publishing.

Never send a database password or secret key in support chats. Backups, compute, storage and bandwidth are governed by Supabase plan limits and billing; Free capacity is not unlimited or an availability guarantee.

## Troubleshooting

Until BYO connections, schema validation, RLS tests and Storage policy installation ship, use the current supported legacy workflow or wait for the data-provider phase. Do not silently fall back between providers.
