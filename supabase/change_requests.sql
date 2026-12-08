-- Site change requests: admins write them in /admin, Claude works through them and replies.
create table if not exists public.change_requests (
  id uuid primary key default gen_random_uuid(),
  created_at timestamptz not null default now(),
  author_email text not null default lower(coalesce(auth.jwt() ->> 'email', '')),
  body text not null check (char_length(trim(body)) between 1 and 4000),
  priority text not null default 'normal' check (priority in ('low','normal','high')),
  status text not null default 'open' check (status in ('open','in_progress','done','wont_do')),
  response text not null default '',
  resolved_at timestamptz,
  updated_at timestamptz not null default now()
);

alter table public.change_requests enable row level security;

drop policy if exists "requests admin read" on public.change_requests;
create policy "requests admin read" on public.change_requests for select using (public.is_admin());

-- Admins add requests as themselves; new requests always start open with no reply.
drop policy if exists "requests admin insert" on public.change_requests;
create policy "requests admin insert" on public.change_requests for insert
  with check (public.is_admin()
    and author_email = lower(coalesce(auth.jwt() ->> 'email', ''))
    and status = 'open' and response = '' and resolved_at is null);

-- Admins may withdraw a request that hasn't been started yet.
drop policy if exists "requests admin delete open" on public.change_requests;
create policy "requests admin delete open" on public.change_requests for delete
  using (public.is_admin() and status = 'open');

-- Status and replies are written by Claude through the database (service role), so there is
-- deliberately no update policy for signed-in users.
