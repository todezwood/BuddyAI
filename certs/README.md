Public CA certificates (not secrets).

- `supabase-ca.crt`: Supabase's root CA, from the Supabase dashboard (Database settings → SSL).
  The production `DATABASE_URL` points at it with `sslmode=verify-full&sslrootcert=certs/supabase-ca.crt`,
  a path relative to the working directory (the repo root locally, `/app` in the image).
