# Jersey Kingdom

Static storefront + admin on Vercel, data on Supabase (project `jersey-kingdom`, ca-central-1).

- `/1`, `/2`, `/3` — the three designs (Matchday, Classic, Terrace). `/` = design 3.
- `/admin` — store manager (Supabase Auth; only emails in the `admins` table can edit).
- `supabase/schema.sql` — tables, row-level security, `place_order` / `get_order` functions, photo bucket.

Deploy: pushes to `main` deploy automatically on Vercel (no build step).
Add an admin: `insert into public.admins (email) values ('you@example.com');` in the Supabase SQL editor, then sign up at /admin with that email.
