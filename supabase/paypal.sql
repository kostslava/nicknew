-- PayPal Checkout: payment details recorded by the `paypal` edge function (supabase/functions/paypal).
-- Only the edge function (service role) writes these; admins read them through the existing orders policies.
alter table public.orders
  add column if not exists payment_method text not null default '',     -- 'paypal' | 'card' | '' (not paid through checkout)
  add column if not exists paypal_order_id text,
  add column if not exists paypal_capture_id text,
  add column if not exists paid_amount numeric(10,2),
  add column if not exists paid_at timestamptz;

create index if not exists orders_paypal_order_id_idx on public.orders (paypal_order_id);
