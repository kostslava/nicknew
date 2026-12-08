-- Product reviews. For now admins add them by hand (from customer emails) in
-- /admin → Products → Edit → Reviews. Shoppers can only read published ones.
create table if not exists public.reviews (
  id          uuid primary key default gen_random_uuid(),
  product_id  uuid not null references public.products(id) on delete cascade,
  author_name text not null check (char_length(author_name) between 1 and 60),
  location    text not null default '' check (char_length(location) <= 60),
  rating      smallint not null check (rating between 1 and 5),
  title       text not null default '' check (char_length(title) <= 100),
  body        text not null default '' check (char_length(body) <= 2000),
  images      text[] not null default '{}' check (cardinality(images) <= 4),
  size        text not null default '' check (char_length(size) <= 8),
  verified    boolean not null default true,
  published   boolean not null default true,
  review_date date not null default current_date,
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now()
);

create index if not exists reviews_product_idx on public.reviews (product_id, review_date desc);

alter table public.reviews enable row level security;

drop policy if exists "reviews: read published" on public.reviews;
create policy "reviews: read published" on public.reviews
  for select using (published or public.is_admin());

drop policy if exists "reviews: admins insert" on public.reviews;
create policy "reviews: admins insert" on public.reviews
  for insert with check (public.is_admin());

drop policy if exists "reviews: admins update" on public.reviews;
create policy "reviews: admins update" on public.reviews
  for update using (public.is_admin()) with check (public.is_admin());

drop policy if exists "reviews: admins delete" on public.reviews;
create policy "reviews: admins delete" on public.reviews
  for delete using (public.is_admin());

grant select on public.reviews to anon, authenticated;
grant insert, update, delete on public.reviews to authenticated;
