# Agent rules

## Database

**DO NOT LOOK AT THE DB unless the user SPECIFICALLY ASKS YOU TO. You are NOT to read anything there.**

- No queries, dumps, table reads or data inspection against the Supabase database.
- Don't ask for or use DB credentials to get around this.
- Only touch the DB when the user explicitly asks for it in that request.

### The one exception: site change requests
- You MAY read the `public.change_requests` table (the admin "Site changes" list), and ONLY that table.
- When asked to work through them, you may update a request's `status` (`in_progress`, `done`, `wont_do`), `response` and `resolved_at`. Nothing else in that table, and no other table.
- Read only the columns you need to do the work. Never read products, orders, settings, admins, auth or any other table or schema while doing this.
- Access it through Composio's **Supabase MCP** connection.
