# Jersey Kingdom

Static storefront + admin on Vercel, data on Supabase (project `jersey-kingdom`, ca-central-1).

- `/` — the storefront (Terrace design). Old `/1`, `/2`, `/3` links redirect to `/`.
- `/admin` — store manager (Supabase Auth; only emails in the `admins` table can edit).
- `supabase/schema.sql` — tables, row-level security, `place_order` / `get_order` functions, photo bucket.
- `supabase/reviews.sql` — product reviews (admins add them in /admin → Edit product → Reviews; shoppers see published ones).
- `supabase/versions.sql` — fan and player versions: each product has its own price and stock status per version, and `place_order` charges the version picked.
- `supabase/paypal.sql`, `supabase/paypal_express.sql` + `supabase/functions/paypal/`: PayPal Checkout (see below).
- Support email (`jerseykingdomsoccer@gmail.com`) is set in `shared.js` as `SUPPORT_EMAIL`.

Deploy: pushes to `main` deploy automatically on Vercel (no build step).
Add an admin: create the user in Supabase → Authentication → Users, then `insert into public.admins (email) values ('you@example.com');` in the SQL editor. /admin has no sign-up form; it is sign-in only.

## Site change requests
Admins add requests in /admin → **Site changes** (stored in `public.change_requests`). When asked, Claude reads the open ones, makes the changes in this repo, and sets each request's `status` (`in_progress`, `done`, `wont_do`) and `response` directly in the database. Admins can't edit status or replies, only add requests and withdraw ones that haven't started.

## PayPal checkout

Customers pay on the checkout page with the official **PayPal** button or **Debit or credit card** (processed by PayPal, no PayPal account needed). There is no form on our site: PayPal collects the customer's name, email and shipping address, and they are copied onto the order when the payment goes through. Someone who opens PayPal but doesn't pay leaves an **Unfinished** order (admin → Orders → Unfinished), which needs nothing doing. The server part is the Supabase edge function `paypal`: it prices the payment from the database, takes the payment, checks the amount and marks the order **Paid**. Until it is set up, the site falls back to the old PayPal.Me link.

Setup (once):

1. **Use a PayPal Business account** signed up with `jerseykingdomsoccer@gmail.com`, with the business name set to *Jersey Kingdom*. Customers see that name, not a personal one, and refunds are made from this account.
2. Go to [developer.paypal.com](https://developer.paypal.com) → *Apps & Credentials*, log in with that account and create an app. Start in **Sandbox** (test mode).
3. In Supabase → *Edge Functions* → *Secrets*, add:
   - `PAYPAL_CLIENT_ID` and `PAYPAL_CLIENT_SECRET`: the **sandbox** app's Client ID and Secret (test mode)
   - `LIVE_PAYPAL_CLIENT_ID` and `LIVE_PAYPAL_CLIENT_SECRET`: the **live** app's Client ID and Secret (real money)
   - Never put a Secret in the site code.
4. Which keys are used: **live** whenever the live keys are present, otherwise sandbox. To force one, add `PAYPAL_ENV` = `sandbox` or `live`.
5. Admin → Settings shows whether PayPal checkout is connected and in which mode. In sandbox the checkout shows a "Test mode" banner; pay with a sandbox buyer account from the PayPal developer dashboard.

Refunds: open the payment in the PayPal business account (Activity) and press *Refund*. Each paid order in admin shows the PayPal transaction ID to search for.

Deploy the function after changing it: `supabase functions deploy paypal --no-verify-jwt` (it checks the order reference + email itself; the site's publishable key is not a JWT).
