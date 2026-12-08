-- Fan and player versions. Each product can sell either or both, each with its own
-- price and stock status: 'in_stock', 'out_of_stock' or 'off' (not sold).
-- products.price stays as the lowest price on sale (used for "From $X").
alter table public.products
  add column if not exists fan_price numeric(10,2),
  add column if not exists player_price numeric(10,2),
  add column if not exists fan_status text not null default 'in_stock',
  add column if not exists player_status text not null default 'off';

-- Carry over existing products from the old single fit + price.
update public.products set
  fan_price     = case when fit = 'player' then null else price end,
  player_price  = case when fit = 'player' then price else null end,
  fan_status    = case when fit = 'player' then 'off' else 'in_stock' end,
  player_status = case when fit = 'player' then 'in_stock' else 'off' end
where fan_price is null and player_price is null;

alter table public.products drop constraint if exists products_fan_status_chk;
alter table public.products add constraint products_fan_status_chk check (fan_status in ('in_stock', 'out_of_stock', 'off'));
alter table public.products drop constraint if exists products_player_status_chk;
alter table public.products add constraint products_player_status_chk check (player_status in ('in_stock', 'out_of_stock', 'off'));
alter table public.products drop constraint if exists products_version_price_chk;
alter table public.products add constraint products_version_price_chk check (
  (fan_status = 'off' or (fan_price is not null and fan_price >= 0)) and
  (player_status = 'off' or (player_price is not null and player_price >= 0))
);

-- Checkout: price each line by the version the shopper picked.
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
  version text;
  vstatus text;
  vprice numeric(10,2);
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

    -- Older carts have no version: use the one the product sells.
    version := coalesce(nullif(line->>'version',''), case when p.fan_status <> 'off' then 'fan' else 'player' end);
    if version = 'fan' then vstatus := p.fan_status; vprice := p.fan_price;
    elsif version = 'player' then vstatus := p.player_status; vprice := p.player_price;
    else raise exception 'Choose the fan or player version of %', p.name;
    end if;
    if vstatus = 'off' or vprice is null then raise exception 'The % version of % is not sold', version, p.name; end if;
    if vstatus = 'out_of_stock' then raise exception 'The % version of % is out of stock', version, p.name; end if;

    patch := nullif(trim(coalesce(line->>'patch','')), '');
    if patch is not null and not (patch = any(s.patch_options)) then patch := null; end if;
    personal := nullif(left(trim(coalesce(line->>'personalization','')), 24), '');
    unit := vprice
      + case when patch is not null then s.patch_price else 0 end
      + case when personal is not null then s.personalization_price else 0 end;
    items := items || jsonb_build_object(
      'product_id', p.id, 'name', p.name, 'subtitle', p.subtitle, 'size', size, 'qty', qty, 'version', version,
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

revoke all on function public.place_order(jsonb, jsonb) from public;
grant execute on function public.place_order(jsonb, jsonb) to anon, authenticated;
