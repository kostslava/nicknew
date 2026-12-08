# Jersey Kingdom

Static storefront + admin on Vercel, data on Supabase (project `jersey-kingdom`, ca-central-1).

- `/` — the storefront (Terrace design). Old `/1`, `/2`, `/3` links redirect to `/`.
- `/admin` — store manager (Supabase Auth; only emails in the `admins` table can edit).
- `supabase/schema.sql` — tables, row-level security, `place_order` / `get_order` functions, photo bucket.
- `supabase/reviews.sql` — product reviews (admins add them in /admin → Edit product → Reviews; shoppers see published ones).
- `supabase/versions.sql` — fan and player versions: each product has its own price and stock status per version, and `place_order` charges the version picked.
- Support email (`jerseykingdomsoccer@gmail.com`) is set in `shared.js` as `SUPPORT_EMAIL`.

Deploy: pushes to `main` deploy automatically on Vercel (no build step).
Add an admin: create the user in Supabase → Authentication → Users, then `insert into public.admins (email) values ('you@example.com');` in the SQL editor. /admin has no sign-up form; it is sign-in only.

## Site change requests
Admins add requests in /admin → **Site changes** (stored in `public.change_requests`). When asked, Claude reads the open ones, makes the changes in this repo, and sets each request's `status` (`in_progress`, `done`, `wont_do`) and `response` directly in the database. Admins can't edit status or replies, only add requests and withdraw ones that haven't started.
