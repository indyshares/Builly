# Authentication and Security

## Identity

Central Supabase Auth is the intended identity provider. Frontend uses the publishable key only. Worker verifies Bearer access tokens with Supabase Auth; privileged Worker operations require explicit authorization beyond authentication.

Email/password sign-in and signup use Supabase Auth. Google sign-in is a Supabase Auth provider and automatically creates an Auth account on first successful sign-in. Google Drive/Sheets OAuth is separate.

## Backup-code recovery

- Ten one-time 128-bit codes are created server-side.
- Only HMAC-SHA-256 hashes are stored; code status is `unused`, `reserved`, `used` or `revoked`.
- Plaintext is returned once and downloadable as `builly-backup-code-{user_id}.txt`.
- Recovery code maps the user; caller-supplied user IDs are never trusted.
- Worker rate-limits recovery attempts, reserves a code atomically, updates the Supabase password through Auth Admin and finalizes/reverts the reservation.
- Password reset does not send an email link.
- `SUPABASE_SECRET_KEY` and `BACKUP_CODE_PEPPER` are Worker-only; rotating the pepper invalidates outstanding backup codes.

## Remaining review

RLS for the future control/data plane, BYO credential encryption/key rotation, URL/SSRF validation, billing cron, upload validation and publishing authorization still require implementation and adversarial tests. Never claim whole-product security complete based only on the recovery path.
