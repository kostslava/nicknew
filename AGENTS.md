# Agent rules

## Database

**DO NOT LOOK AT THE DATA IN THE DB. It is private to the store admins. You are NOT to read any rows.**

- Never select, dump, export or otherwise inspect row data (products, orders, customers, settings, admins, auth, reviews, anything).
- Don't ask for or use DB credentials to get around this.
- Access the DB only through Composio's **Supabase MCP** connection.

### What you MAY do
- **Change the schema and write**: migrations, new tables/columns, RLS policies, functions, and backfill `update`s, when the work needs it. Keep migrations in `supabase/` as `.sql` files too.
- **Read schema, not data**: function and table definitions (`supabase/*.sql` in this repo, or catalog queries like `pg_get_functiondef`) are fine. Row contents are not.
- Write queries may only return ids/counts (e.g. `returning id`), never row contents.

### The one table you may read: site change requests
- You MAY read `public.change_requests` (the admin "Site changes" list) to work through it.
- You may update a request's `status` (`in_progress`, `done`, `wont_do`), `response` and `resolved_at`.
- Read only the columns you need.
