/**
 * supabase/functions/create-holding-fee/index.ts
 *
 * HTTP Edge Function called by the React Native app when a customer taps
 * "Claim". It reserves the bottle, creates the claim, and returns a
 * Stripe clientSecret for the payment sheet.
 *
 * POST /functions/v1/create-holding-fee
 * Authorization: Bearer <user-jwt>
 * Content-Type: application/json
 *
 * Body:
 *   { "dropBottleId": "uuid" }
 *
 * Response 200:
 *   { "clientSecret": "pi_xxx_secret_xxx", "claimId": "uuid", "holdingFeeAmountCents": 225 }
 *
 * The mobile app passes clientSecret to the Stripe payment sheet.
 * After payment, the stripe-webhook function sets stripe_payment_intent_id
 * on the claim, confirming the charge.
 */

// deno-lint-ignore-file no-explicit-any
import { createClient } from 'npm:@supabase/supabase-js@2';
import { createStripeClient, createHoldingFeePayment, StripeError } from '../_shared/stripe.ts';

const CORS_HEADERS = {
  'Access-Control-Allow-Origin':  '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
};

Deno.serve(async (req: Request) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: CORS_HEADERS });
  if (req.method !== 'POST') return jsonError('Method not allowed', 405);

  // ── Env ─────────────────────────────────────────────────────────────────────
  const stripeSecretKey    = Deno.env.get('STRIPE_SECRET_KEY')!;
  const supabaseUrl        = Deno.env.get('SUPABASE_URL')!;
  const supabaseAnonKey    = Deno.env.get('SUPABASE_ANON_KEY')!;
  const supabaseServiceKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!;

  // ── Auth: extract user JWT from Authorization header ────────────────────────
  const authHeader = req.headers.get('Authorization');
  if (!authHeader?.startsWith('Bearer ')) {
    return jsonError('Missing or invalid Authorization header', 401);
  }
  const userJwt = authHeader.slice(7);

  // User client — respects RLS, identifies the caller
  const userClient = createClient(supabaseUrl, supabaseAnonKey, {
    auth: { persistSession: false },
    global: { headers: { Authorization: `Bearer ${userJwt}` } },
  });
  // Service client — bypasses RLS for writes that cross ownership boundaries
  const adminClient = createClient(supabaseUrl, supabaseServiceKey, {
    auth: { persistSession: false },
  });

  // ── Validate authenticated user ──────────────────────────────────────────────
  const { data: { user }, error: authError } = await userClient.auth.getUser();
  if (authError || !user) {
    return jsonError('Unauthorized', 401);
  }

  // ── Parse request body ───────────────────────────────────────────────────────
  let body: { dropBottleId?: string };
  try {
    body = await req.json();
  } catch {
    return jsonError('Invalid JSON body', 400);
  }

  const { dropBottleId } = body;
  if (!dropBottleId) {
    return jsonError('Missing required field: dropBottleId', 400);
  }

  // ── Fetch bottle, drop, and store ────────────────────────────────────────────
  const { data: bottle, error: bottleError } = await userClient
    .from('drop_bottles')
    .select(`
      id, price, quantity_remaining,
      drop:drops (
        id, status, store_id, pickup_window_hours,
        store:stores ( id, stripe_account_id, verification_status )
      )
    `)
    .eq('id', dropBottleId)
    .single<BottleWithDrop>();

  if (bottleError || !bottle) {
    return jsonError(`Bottle not found: ${bottleError?.message ?? 'unknown'}`, 404);
  }

  const drop  = bottle.drop as any;
  const store = drop.store as any;

  // ── Business rule validations ─────────────────────────────────────────────────
  if (drop.status !== 'live') {
    return jsonError(`Drop is not live (status: ${drop.status})`, 409);
  }
  if (bottle.quantity_remaining < 1) {
    return jsonError('No bottles remaining for this drop', 409);
  }
  if (store.verification_status !== 'approved') {
    return jsonError('Store is not approved to receive payments', 409);
  }
  if (!store.stripe_account_id) {
    return jsonError('Store has not completed Stripe Connect onboarding', 409);
  }

  // ── Fetch or create Stripe customer for this user ────────────────────────────
  const { data: userProfile, error: profileError } = await adminClient
    .from('users')
    .select('id, stripe_customer_id, email, full_name')
    .eq('id', user.id)
    .single<UserProfile>();

  if (profileError || !userProfile) {
    return jsonError('User profile not found', 500);
  }

  const stripe = createStripeClient(stripeSecretKey);

  let stripeCustomerId = userProfile.stripe_customer_id;
  if (!stripeCustomerId) {
    const customer = await stripe.customers.create({
      email:    userProfile.email,
      name:     userProfile.full_name ?? undefined,
      metadata: { burbo_user_id: user.id },
    });
    stripeCustomerId = customer.id;

    // Persist for future charges
    await adminClient
      .from('users')
      .update({ stripe_customer_id: stripeCustomerId })
      .eq('id', user.id);
  }

  // ── Create claim record BEFORE the PaymentIntent ──────────────────────────────
  // The claim is created with status 'active' so the bottle is reserved
  // immediately. stripe_payment_intent_id is NULL until the webhook confirms
  // payment (payment_intent.succeeded). If payment fails, the webhook sets
  // status = 'failed' and the DB trigger restores quantity_remaining.
  const expiresAt = new Date(
    Date.now() + drop.pickup_window_hours * 60 * 60 * 1000,
  ).toISOString();

  // Claim code is auto-generated by DB default: encode(gen_random_bytes(6),'hex')
  const { data: claim, error: claimError } = await adminClient
    .from('claims')
    .insert({
      drop_bottle_id:          dropBottleId,
      customer_id:             user.id,
      store_id:                drop.store_id,
      status:                  'active',
      holding_fee_amount:      Math.round(bottle.price * 100) * 0.05 / 100, // in dollars
      expires_at:              expiresAt,
    })
    .select('id')
    .single<{ id: string }>();

  if (claimError || !claim) {
    // Could fail if quantity_remaining trigger fires and finds 0 bottles
    return jsonError(`Could not create claim: ${claimError?.message ?? 'unknown'}`, 409);
  }

  // ── Create Stripe PaymentIntent ───────────────────────────────────────────────
  let result: Awaited<ReturnType<typeof createHoldingFeePayment>>;
  try {
    result = await createHoldingFeePayment(stripe, {
      stripeCustomerId,
      bottlePriceCents: Math.round(bottle.price * 100),
      storeStripeAccountId: store.stripe_account_id,
      metadata: {
        claimId:     claim.id,
        customerId:  user.id,
        storeId:     drop.store_id,
        dropBottleId,
      },
    });
  } catch (err: any) {
    // PaymentIntent creation failed — clean up the pre-created claim
    await adminClient
      .from('claims')
      .update({ status: 'failed' })
      .eq('id', claim.id);

    console.error('[create-holding-fee] PaymentIntent creation failed:', err.message);
    return jsonError(
      err instanceof StripeError ? err.message : 'Payment setup failed',
      502,
    );
  }

  return jsonOk({
    clientSecret:           result.clientSecret,
    claimId:                claim.id,
    holdingFeeAmountCents:  result.holdingFeeAmountCents,
    expiresAt,
  });
});

// ─── Internal types ───────────────────────────────────────────────────────────

interface BottleWithDrop {
  id: string;
  price: number;
  quantity_remaining: number;
  drop: {
    id: string;
    status: string;
    store_id: string;
    pickup_window_hours: number;
    store: {
      id: string;
      stripe_account_id: string | null;
      verification_status: string;
    };
  };
}

interface UserProfile {
  id: string;
  stripe_customer_id: string | null;
  email: string;
  full_name: string | null;
}

// ─── Response helpers ─────────────────────────────────────────────────────────

function jsonOk(body: unknown): Response {
  return new Response(JSON.stringify(body), {
    status: 200,
    headers: { ...CORS_HEADERS, 'Content-Type': 'application/json' },
  });
}

function jsonError(message: string, status: number): Response {
  return new Response(JSON.stringify({ error: message }), {
    status,
    headers: { ...CORS_HEADERS, 'Content-Type': 'application/json' },
  });
}
