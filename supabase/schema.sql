-- Jersey Kingdom schema (already applied to the Supabase project). Safe to re-run.

create table if not exists public.admins (
  email text primary key
);

create or replace function public.is_admin()
returns boolean
language sql stable security definer set search_path = public
as $$
  select exists (
    select 1 from public.admins
    where lower(email) = lower(coalesce(auth.jwt() ->> 'email', ''))
  );
$$;

create table if not exists public.products (
  id uuid primary key default gen_random_uuid(),
  slug text unique not null,
  name text not null,
  subtitle text not null default '',
  category text not null default 'home',
  fit text not null default 'fan',
  price numeric(10,2) not null check (price >= 0),
  description text not null default '',
  images text[] not null default '{}',
  sizes text[] not null default '{S,M,L,XL,XXL}',
  color text not null default '#1F4FA3',
  accent text not null default '#FFFFFF',
  active boolean not null default true,
  featured boolean not null default false,
  sort integer not null default 0,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists public.settings (
  id integer primary key default 1 check (id = 1),
  store_name text not null default 'Jersey Kingdom',
  paypal_handle text not null default 'JerseyKingdomSoccer',
  payment_instructions text not null default 'Choose "Paying for an item or service" in PayPal and put your order reference in the note.',
  patch_options text[] not null default '{League,Cup}',
  patch_price numeric(10,2) not null default 5,
  personalization_price numeric(10,2) not null default 8,
  delivery_estimate text not null default '10–20 days',
  return_days integer not null default 14,
  contact_email text not null default '',
  updated_at timestamptz not null default now()
);
insert into public.settings (id) values (1) on conflict (id) do nothing;

create table if not exists public.orders (
  id uuid primary key default gen_random_uuid(),
  ref text unique not null,
  created_at timestamptz not null default now(),
  customer_name text not null,
  email text not null,
  phone text not null default '',
  address jsonb not null,
  note text not null default '',
  items jsonb not null,
  total numeric(10,2) not null,
  status text not null default 'awaiting_payment'
    check (status in ('awaiting_payment','paid','shipped','completed','cancelled')),
  tracking text not null default '',
  admin_note text not null default '',
  updated_at timestamptz not null default now()
);

alter table public.admins enable row level security;
alter table public.products enable row level security;
alter table public.settings enable row level security;
alter table public.orders enable row level security;

drop policy if exists "admins read" on public.admins;
create policy "admins read" on public.admins for select using (public.is_admin());

drop policy if exists "products public read" on public.products;
create policy "products public read" on public.products for select using (active or public.is_admin());
drop policy if exists "products admin insert" on public.products;
create policy "products admin insert" on public.products for insert with check (public.is_admin());
drop policy if exists "products admin update" on public.products;
create policy "products admin update" on public.products for update using (public.is_admin()) with check (public.is_admin());
drop policy if exists "products admin delete" on public.products;
create policy "products admin delete" on public.products for delete using (public.is_admin());

drop policy if exists "settings public read" on public.settings;
create policy "settings public read" on public.settings for select using (true);
drop policy if exists "settings admin update" on public.settings;
create policy "settings admin update" on public.settings for update using (public.is_admin()) with check (public.is_admin());

drop policy if exists "orders admin read" on public.orders;
create policy "orders admin read" on public.orders for select using (public.is_admin());
drop policy if exists "orders admin update" on public.orders;
create policy "orders admin update" on public.orders for update using (public.is_admin()) with check (public.is_admin());
drop policy if exists "orders admin delete" on public.orders;
create policy "orders admin delete" on public.orders for delete using (public.is_admin());

-- Customers place orders only through this function, which prices everything from the database.
create or replace function public.place_order(customer jsonb, cart jsonb)
returns jsonb
language plpgsql security definer set search_path = public
as $$
declare
  s public.settings;
  line jsonb;
  p public.products;
  qty integer;
  size text;
  patch text;
  personal text;
  unit numeric(10,2);
  items jsonb := '[]'::jsonb;
  total numeric(10,2) := 0;
  new_ref text;
  addr jsonb;
begin
  select * into s from public.settings where id = 1;

  if coalesce(trim(customer->>'name'),'') = '' then raise exception 'Name is required'; end if;
  if coalesce(customer->>'email','') !~ '^[^@\s]+@[^@\s]+\.[^@\s]+$' then raise exception 'A valid email is required'; end if;
  addr := jsonb_build_object(
    'street', left(trim(coalesce(customer->>'street','')), 200),
    'city', left(trim(coalesce(customer->>'city','')), 100),
    'region', left(trim(coalesce(customer->>'region','')), 100),
    'postal', left(trim(coalesce(customer->>'postal','')), 20),
    'country', left(trim(coalesce(customer->>'country','')), 60)
  );
  if addr->>'street' = '' or addr->>'city' = '' or addr->>'postal' = '' or addr->>'country' = '' then
    raise exception 'Full shipping address is required';
  end if;
  if jsonb_typeof(cart) <> 'array' or jsonb_array_length(cart) = 0 then raise exception 'Cart is empty'; end if;
  if jsonb_array_length(cart) > 30 then raise exception 'Too many items'; end if;

  for line in select * from jsonb_array_elements(cart) loop
    select * into p from public.products where id = (line->>'product_id')::uuid and active;
    if not found then raise exception 'A product in your cart is no longer available'; end if;
    qty := greatest(1, least(20, coalesce((line->>'qty')::int, 1)));
    size := coalesce(line->>'size','');
    if not (size = any(p.sizes)) then raise exception 'Size % is not available for %', size, p.name; end if;
    patch := nullif(trim(coalesce(line->>'patch','')), '');
    if patch is not null and not (patch = any(s.patch_options)) then patch := null; end if;
    personal := nullif(left(trim(coalesce(line->>'personalization','')), 24), '');
    unit := p.price
      + case when patch is not null then s.patch_price else 0 end
      + case when personal is not null then s.personalization_price else 0 end;
    items := items || jsonb_build_object(
      'product_id', p.id, 'name', p.name, 'subtitle', p.subtitle, 'size', size, 'qty', qty,
      'patch', patch, 'personalization', personal, 'unit_price', unit,
      'image', case when array_length(p.images,1) > 0 then p.images[1] else null end
    );
    total := total + unit * qty;
  end loop;

  new_ref := 'JK-' || upper(substr(replace(gen_random_uuid()::text, '-', ''), 1, 6));
  insert into public.orders (ref, customer_name, email, phone, address, note, items, total)
  values (new_ref, left(trim(customer->>'name'),100), lower(trim(customer->>'email')),
          left(trim(coalesce(customer->>'phone','')),40), addr,
          left(trim(coalesce(customer->>'note','')),1000), items, total);

  return jsonb_build_object('ref', new_ref, 'total', total);
end;
$$;

-- Customers can look up their own order with ref + email.
create or replace function public.get_order(order_ref text, order_email text)
returns jsonb
language sql stable security definer set search_path = public
as $$
  select jsonb_build_object('ref', ref, 'created_at', created_at, 'items', items, 'total', total,
                            'status', status, 'tracking', tracking, 'customer_name', customer_name)
  from public.orders
  where ref = upper(trim(order_ref)) and email = lower(trim(order_email));
$$;

revoke all on function public.place_order(jsonb, jsonb) from public;
grant execute on function public.place_order(jsonb, jsonb) to anon, authenticated;
grant execute on function public.get_order(text, text) to anon, authenticated;
grant execute on function public.is_admin() to anon, authenticated;

-- Product photo storage
insert into storage.buckets (id, name, public)
values ('product-images', 'product-images', true)
on conflict (id) do update set public = true;

drop policy if exists "product images admin insert" on storage.objects;
create policy "product images admin insert" on storage.objects for insert
  with check (bucket_id = 'product-images' and public.is_admin());
drop policy if exists "product images admin update" on storage.objects;
create policy "product images admin update" on storage.objects for update
  using (bucket_id = 'product-images' and public.is_admin());
drop policy if exists "product images admin delete" on storage.objects;
create policy "product images admin delete" on storage.objects for delete
  using (bucket_id = 'product-images' and public.is_admin());
