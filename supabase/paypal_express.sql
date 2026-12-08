-- PayPal express checkout: customers press PayPal / Card without filling in a form first.
-- Adds the 'checkout' status (unfinished checkout), a shared cart pricer, and start_checkout for the edge function.

alter table public.orders drop constraint if exists orders_status_check;
alter table public.orders add constraint orders_status_check
  check (status in ('checkout','awaiting_payment','paid','shipped','completed','cancelled'));

-- Prices a cart from the database (never trusts prices from the browser). Shared by place_order and start_checkout.
create or replace function public.price_cart(cart jsonb)
returns jsonb
language plpgsql stable security definer set search_path = public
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
begin
  select * into s from public.settings where id = 1;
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

  return jsonb_build_object('items', items, 'total', total);
end;
$$;

-- Customer fills in their details on our site, then pays (used when PayPal checkout is not set up).
create or replace function public.place_order(customer jsonb, cart jsonb)
returns jsonb
language plpgsql security definer set search_path = public
as $$
declare
  priced jsonb;
  new_ref text;
  addr jsonb;
begin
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
  priced := public.price_cart(cart);

  new_ref := 'JK-' || upper(substr(replace(gen_random_uuid()::text, '-', ''), 1, 6));
  insert into public.orders (ref, customer_name, email, phone, address, note, items, total)
  values (new_ref, left(trim(customer->>'name'),100), lower(trim(customer->>'email')),
          left(trim(coalesce(customer->>'phone','')),40), addr,
          left(trim(coalesce(customer->>'note','')),1000), priced->'items', (priced->>'total')::numeric);

  return jsonb_build_object('ref', new_ref, 'total', (priced->>'total')::numeric);
end;
$$;

-- PayPal checkout: the order starts as an "unfinished checkout" with no customer details.
-- Name, email and shipping address come from PayPal when the payment is captured (edge function `paypal`).
-- Only the edge function (service role) may call this.
create or replace function public.start_checkout(cart jsonb, note text default '')
returns jsonb
language plpgsql security definer set search_path = public
as $$
declare
  priced jsonb := public.price_cart(cart);
  new_ref text := 'JK-' || upper(substr(replace(gen_random_uuid()::text, '-', ''), 1, 6));
  new_id uuid;
begin
  insert into public.orders (ref, customer_name, email, address, note, items, total, status)
  values (new_ref, '', '', '{}'::jsonb, left(trim(coalesce(note,'')),1000), priced->'items', (priced->>'total')::numeric, 'checkout')
  returning id into new_id;
  return jsonb_build_object('id', new_id, 'ref', new_ref, 'total', (priced->>'total')::numeric, 'items', priced->'items');
end;
$$;

revoke all on function public.price_cart(jsonb) from public, anon, authenticated;
revoke all on function public.start_checkout(jsonb, text) from public, anon, authenticated;
grant execute on function public.price_cart(jsonb) to service_role;
grant execute on function public.start_checkout(jsonb, text) to service_role;
revoke all on function public.place_order(jsonb, jsonb) from public;
grant execute on function public.place_order(jsonb, jsonb) to anon, authenticated;
