// PayPal Checkout for Jersey Kingdom.
//
// The browser never sees the PayPal secret. It asks this function to:
//   config  → public client id + environment (so the site knows whether PayPal checkout is set up)
//   start   → checkout page: save the cart as an unfinished order (priced from the database) and open a
//             PayPal payment for it. PayPal collects the buyer's name, email and shipping address.
//   create  → order page: open a PayPal payment for an existing unpaid order (ref + email)
//   capture → take the payment after the customer approves it, check the amount, mark our order paid,
//             and copy the buyer's name, email and shipping address from PayPal onto the order
//
// Secrets (Supabase dashboard → Edge Functions → Secrets):
//   PAYPAL_CLIENT_ID, PAYPAL_CLIENT_SECRET             sandbox (test) keys
//   LIVE_PAYPAL_CLIENT_ID, LIVE_PAYPAL_CLIENT_SECRET   live keys (real money)
//   PAYPAL_ENV (optional) "live" or "sandbox". If not set: live when live keys exist, otherwise sandbox.
// SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY are provided by Supabase automatically.
//
// Deployed with verify_jwt = false: the site uses a publishable key (not a JWT). Amounts always come from our
// database and from PayPal; existing orders need reference + email; capture needs the buyer-approved PayPal id.
import { createClient } from 'npm:@supabase/supabase-js@2';

const BRAND = 'Jersey Kingdom';
const DESCRIPTOR = 'JERSEYKINGDOM'; // shows on card statements (PayPal adds its own prefix)

// .trim(): pasted secrets often carry a stray space or newline, which PayPal rejects.
const env = (name: string) => (Deno.env.get(name) ?? '').trim();
// Live keys may be saved as LIVE_PAYPAL_… or live_PAYPAL_….
const liveEnv = (name: string) => env(`LIVE_${name}`) || env(`live_${name}`);
const HAS_LIVE = !!(liveEnv('PAYPAL_CLIENT_ID') && liveEnv('PAYPAL_CLIENT_SECRET'));
const MODE = env('PAYPAL_ENV').toLowerCase();
const ENV: 'live' | 'sandbox' = MODE === 'live' || MODE === 'sandbox' ? MODE : HAS_LIVE ? 'live' : 'sandbox';
const CLIENT_ID = ENV === 'live' ? liveEnv('PAYPAL_CLIENT_ID') : env('PAYPAL_CLIENT_ID');
const SECRET = ENV === 'live' ? liveEnv('PAYPAL_CLIENT_SECRET') : env('PAYPAL_CLIENT_SECRET');
const API = ENV === 'live' ? 'https://api-m.paypal.com' : 'https://api-m.sandbox.paypal.com';

const db = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!, {
  auth: { persistSession: false },
});

const cors = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
};
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...cors, 'Content-Type': 'application/json' } });
const fail = (message: string, status = 400) => json({ error: message }, status);

// PayPal access tokens last hours; reuse one per function instance instead of signing in on every call.
let cached: { value: string; until: number } | null = null;
async function token(): Promise<string> {
  if (cached && Date.now() < cached.until) return cached.value;
  const res = await fetch(`${API}/v1/oauth2/token`, {
    method: 'POST',
    headers: { Authorization: 'Basic ' + btoa(`${CLIENT_ID}:${SECRET}`), 'Content-Type': 'application/x-www-form-urlencoded' },
    body: 'grant_type=client_credentials',
  });
  if (!res.ok) {
    // Log PayPal's reason (e.g. invalid_client = wrong id/secret pair, or live keys used in sandbox) — never the secret.
    const why = await res.json().catch(() => ({}));
    throw new Error(`PayPal sign-in failed (${ENV}, HTTP ${res.status}): ${why.error ?? ''} ${why.error_description ?? ''}`);
  }
  const t = await res.json();
  cached = { value: t.access_token, until: Date.now() + Math.max(60, Number(t.expires_in || 0) - 300) * 1000 };
  return t.access_token;
}

async function paypal(path: string, init: RequestInit & { requestId?: string } = {}) {
  const headers: Record<string, string> = { Authorization: `Bearer ${await token()}`, 'Content-Type': 'application/json' };
  if (init.requestId) headers['PayPal-Request-Id'] = init.requestId; // makes retries safe (no double charge)
  const res = await fetch(`${API}${path}`, { ...init, headers });
  const data = await res.json().catch(() => ({}));
  return { ok: res.ok, status: res.status, data };
}

// Our order, looked up the same way customers look it up: reference + email.
async function findOrder(ref: unknown, email: unknown) {
  const r = String(ref ?? '').trim().toUpperCase();
  const e = String(email ?? '').trim().toLowerCase();
  if (!r || !e) return null;
  const { data } = await db.from('orders')
    .select('id, ref, email, total, status, items, paypal_order_id, paid_at')
    .eq('ref', r).eq('email', e).maybeSingle();
  return data;
}

const money = (n: number | string) => Number(n).toFixed(2);

type OurOrder = { id: string; ref: string; total: number | string; items: unknown };

// Opens a PayPal payment for one of our orders. askAddress: let PayPal collect the shipping address.
async function openPayment(order: OurOrder, askAddress: boolean) {
  const count = (order.items as { qty: number }[]).reduce((n, i) => n + Number(i.qty || 0), 0);
  const { ok, data } = await paypal('/v2/checkout/orders', {
    method: 'POST',
    body: JSON.stringify({
      intent: 'CAPTURE',
      purchase_units: [{
        reference_id: order.ref,
        invoice_id: order.ref,          // PayPal refuses a second payment for the same invoice
        custom_id: order.id,
        description: `${BRAND} order ${order.ref} (${count} ${count === 1 ? 'shirt' : 'shirts'})`,
        soft_descriptor: DESCRIPTOR,
        amount: { currency_code: 'USD', value: money(order.total) },
      }],
      application_context: {
        brand_name: BRAND,              // what the customer sees on the PayPal page
        shipping_preference: askAddress ? 'GET_FROM_FILE' : 'NO_SHIPPING',
        user_action: 'PAY_NOW',
      },
    }),
  });
  if (!ok) { console.error('create failed', data); throw new Error('PayPal could not start the payment. Please try again.'); }
  await db.from('orders').update({ paypal_order_id: data.id, updated_at: new Date().toISOString() }).eq('id', order.id);
  return data.id as string;
}

const countryName = (code: string) => {
  try { return new Intl.DisplayNames(['en'], { type: 'region' }).of(code) ?? code; } catch { return code; }
};

// Buyer details from a captured PayPal order. Works for PayPal accounts and guest card checkout.
// deno-lint-ignore no-explicit-any
function buyer(data: any) {
  const ship = data.purchase_units?.[0]?.shipping ?? {};
  const a = ship.address ?? {};
  const payer = data.payer ?? {};
  const card = data.payment_source?.card ?? {};
  const name = ship.name?.full_name || [payer.name?.given_name, payer.name?.surname].filter(Boolean).join(' ') || card.name || '';
  return {
    customer_name: String(name).slice(0, 100),
    email: String(payer.email_address ?? data.payment_source?.paypal?.email_address ?? '').trim().toLowerCase().slice(0, 200),
    phone: String(payer.phone?.phone_number?.national_number ?? '').slice(0, 40),
    address: {
      street: [a.address_line_1, a.address_line_2].filter(Boolean).join(', ').slice(0, 200),
      city: String(a.admin_area_2 ?? '').slice(0, 100),
      region: String(a.admin_area_1 ?? '').slice(0, 100),
      postal: String(a.postal_code ?? '').slice(0, 20),
      country: a.country_code ? countryName(a.country_code) : '',
    },
  };
}

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: cors });
  if (req.method !== 'POST') return fail('Use POST', 405);
  let body: Record<string, unknown> = {};
  try { body = await req.json(); } catch { return fail('Bad request'); }

  if (body.action === 'config') {
    const info = { env: ENV, live_keys_found: HAS_LIVE }; // yes/no only, never the keys
    if (!CLIENT_ID || !SECRET) return json({ client_id: null, ...info, problem: 'missing' });
    // Only offer the PayPal buttons if PayPal accepts our keys; otherwise the site falls back to the PayPal.Me link.
    try { await token(); } catch (e) { console.error(e); return json({ client_id: null, ...info, problem: 'rejected' }); }
    return json({ client_id: CLIENT_ID, ...info });
  }
  if (!CLIENT_ID || !SECRET) return fail('PayPal checkout is not set up yet.', 503);

  try {
    if (body.action === 'start') {
      // Checkout page: no form, PayPal collects the customer's details.
      const cart = Array.isArray(body.cart) ? body.cart : [];
      const { data: order, error } = await db.rpc('start_checkout', { cart, note: String(body.note ?? '') });
      if (error) return fail(error.message || 'Could not start checkout.', 400); // e.g. out of stock, size gone
      const id = await openPayment(order, true);
      return json({ id, ref: order.ref });
    }

    if (body.action === 'create') {
      // Order page: pay an existing unpaid order (its address is already on file).
      const order = await findOrder(body.ref, body.email);
      if (!order) return fail('Order not found.', 404);
      if (order.status !== 'awaiting_payment') return fail('This order is already paid or closed.', 409);
      return json({ id: await openPayment(order, false) });
    }

    if (body.action === 'capture') {
      const ppId = String(body.paypal_order_id ?? '');
      if (!/^[A-Z0-9]+$/.test(ppId)) return fail('Bad payment id.');
      const { data: order } = await db.from('orders')
        .select('id, ref, email, total, status, paid_at')
        .eq('paypal_order_id', ppId).maybeSingle();
      if (!order) return fail('Payment does not match an order.', 404);
      if (order.paid_at) return json({ status: order.status === 'paid' || order.status === 'shipped' || order.status === 'completed' ? 'paid' : 'pending', ref: order.ref, email: order.email });

      // Make sure this PayPal order really belongs to this order before taking the money.
      const check = await paypal(`/v2/checkout/orders/${ppId}`);
      if (!check.ok || check.data.purchase_units?.[0]?.reference_id !== order.ref) return fail('Payment does not match this order.', 409);

      const { ok, data } = await paypal(`/v2/checkout/orders/${ppId}/capture`, { method: 'POST', requestId: `capture-${ppId}` });
      if (!ok) {
        const issue = data?.details?.[0]?.issue;
        if (issue === 'INSTRUMENT_DECLINED') return json({ status: 'declined' }); // let them pick another card / funding
        console.error('capture failed', data);
        return fail('PayPal could not complete the payment. You have not been charged.', 502);
      }
      const capture = data.purchase_units?.[0]?.payments?.captures?.[0];
      const paid = Number(capture?.amount?.value);
      const method = data.payment_source?.card ? 'card' : 'paypal';
      const completed = capture?.status === 'COMPLETED';
      const amountOk = completed && capture?.amount?.currency_code === 'USD' && money(paid) === money(order.total);
      const fromCheckout = order.status === 'checkout';
      const who = fromCheckout ? buyer(data) : null; // only fill details for orders started without a form
      const now = new Date().toISOString();
      await db.from('orders').update({
        ...(who ?? {}),
        payment_method: method,
        paypal_capture_id: capture?.id ?? null,
        paid_amount: Number.isFinite(paid) ? paid : null,
        paid_at: completed ? now : null,
        // Paid only when PayPal says completed for exactly the right amount; otherwise the admin reviews it.
        status: amountOk ? 'paid' : 'awaiting_payment',
        updated_at: now,
      }).eq('id', order.id);
      if (!amountOk) console.error('capture needs review', order.ref, capture?.status, capture?.amount);
      return json({ status: amountOk ? 'paid' : 'pending', ref: order.ref, email: who?.email || order.email });
    }

    return fail('Unknown action');
  } catch (e) {
    console.error(e);
    return fail('Payment service error. Please try again.', 500);
  }
});
