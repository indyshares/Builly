-- Convert the license key columns from bytea to base64 text.
-- The Worker encrypts license keys with AES-GCM (encryptSecret) and stores
-- base64 strings for ciphertext and IV, matching the existing pattern used
-- for workspace credentials.

alter table public.licenses
  alter column encrypted_license_key type text
  using encode(encrypted_license_key, 'base64');

alter table public.licenses
  alter column encryption_iv type text
  using encode(encryption_iv, 'base64');
