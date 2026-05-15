/**
 * supabase/functions/stripe-webhook/index.ts
 *
 * Stripe webhook endpoint for the Burbo payment flow.
 *
 * Register this URL in your Stripe Dashboard → Developers → Webhooks:
 *   https://<project-ref>.supabase.co/functions/v1/stripe-webhook
 *
 * Events to enable in the Stripe Dashboard:
 *   payment_intent.succeeded
 *   payment_intent.payment_failed
 *   charge.dispute.created
 *   account.updated          ← for Connect account verification status
 *
 * Required Edge Function secrets (supabase secrets set ...):
 *   STRIPE_SECRET_KEY
 *   STRIPE_WEBHOOK_SECRET     ← from Stripe Dashboard → Webhooks → signing secret
 *   SUPABASE_URL              ← auto-injected by Supabase
 *   SUPABASE_SERVICE_ROLE_KEY ← auto-injected by Supabase
 */

// deno-lint-ignore-file no-explicit-any
import Stripe from 'npm:stripe@17';
import { createClient } from 'npm:@supabase/supabase-js@2';
import { createStripeClient, StripeError } from '../_shared/stripe.ts';

// ─── Bootstrap ───────────────────────────────────────────────────────────────

const CORS_HEADERS = {
  'Access-Control-Allow-Origin':  '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type, stripe-signature',
};

Deno.serve(async (req: Request) => {
  // Stripe never sends OPTIONS, but handle it for dev tooling
  if (req.method === 'OPTIONS') {
    return new Response('ok', { headers: CORS_HEADERS });
  }
  if (req.method !== 'POST') {
    return new Response('Method not allowed', { status: 405 });
  }

  // ── Read env ─────────────────────────────────────────────────────────────────
  const stripeSecretKey   = Deno.env.get('STRIPE_SECRET_KEY');
  const webhookSecret     = Deno.env.get('STRIPE_WEBHOOK_SECRET');
  const supabaseUrl       = Deno.env.get('SUPABASE_URL');
  const supabaseServiceKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY');

  if (!stripeSecretKey || !webhookSecret || !supabaseUrl || !supabaseServiceKey) {
    console.error('[webhook] Missing required environment variables');
    return jsonError('Server misconfiguration', 500);
  }

  const stripe   = createStripeClient(stripeSecretKey);
  // Service-role client: bypasses RLS so the webhook can write to any table
  const supabase = createClient(supabaseUrl, supabaseServiceKey, {
    auth: { persistSession: false },
  });

  // ── Verify Stripe signature ───────────────────────────────────────────────────
  const sig  = req.headers.get('stripe-signature');
  const body = await req.text(); // Must be raw text — not parsed JSON

  if (!sig) {
    console.warn('[webhook] Missing stripe-signature header');
    return jsonError('Missing stripe-signature', 400);
  }

  let event: Stripe.Event;
  try {
    // constructEventAsync uses Web Crypto API (preferred in Deno)
    event = await stripe.webhooks.constructEventAsync(body, sig, webhookSecret);
  } catch (err: any) {
    console.error('[webhook] Signature verification failed:', err.message);
    return jsonError(`Webhook signature verification failed: ${err.message}`, 400);
  }

  console.log(`[webhook] Received event: ${event.type} (${event.id})`);

  // ── Route event ───────────────────────────────────────────────────────────────
  try {
    switch (event.type) {
      case 'payment_intent.succeeded':
        await handlePaymentIntentSucceeded(event, supabase);
        break;

      case 'payment_intent.payment_failed':
        await handlePaymentIntentFailed(event, supabase);
        break;

      case 'charge.dispute.created':
        await handleDisputeCreated(event, supabase);
        break;

      case 'account.updated':
        await handleConnectAccountUpdated(event, supabase);
        break;

      default:
        console.log(`[webhook] Ignored event type: ${event.type}`);
    }

    return jsonOk({ received: true, event_id: event.id });
  } catch (err: any) {
    // Return 500 so Stripe retries the event (up to its retry policy)
    console.error(`[webhook] Error handling ${event.type} (${event.id}):`, err);
    return jsonError(err instanceof StripeError ? err.message : 'Internal error', 500);
  }
});

// =============================================================================
// Event handlers
// =============================================================================

/**
 * payment_intent.succeeded
 *
 * Fired after the customer completes payment in the mobile app.
 * The claim record was pre-created by the create-holding-fee Edge Function
 * with status 'active' and stripe_payment_intent_id = NULL.
 * This handler sets stripe_payment_intent_id, confirming the payment.
 */
async function handlePaymentIntentSucceeded(
  event: Stripe.Event,
  supabase: ReturnType<typeof createClient>,
): Promise<void> {
  const pi = event.data.object as Stripe.PaymentIntent;

  // Only process Burbo holding fee payments
  if (pi.metadata?.burbo_type !== 'holding_fee') {
    console.log(`[payment_intent.succeeded] Skipping PI ${pi.id} (not a holding fee)`);
    return;
  }

  const claimId = pi.metadata?.claim_id;
  if (!claimId) {
    console.error(`[payment_intent.succeeded] PI ${pi.id} is missing claim_id metadata`);
    return;
  }

  // Update the claim to record confirmed payment
  const { data: updatedRows, error } = await supabase
    .from('claims')
    .update({ stripe_payment_intent_id: pi.id })
    .eq('id', claimId)
    .eq('status', 'active')           // Idempotency guard — skip if already updated
    .select('id, status');

  if (error) {
    throw new StripeError(
      `Failed to update claim ${claimId} with PaymentIntent ${pi.id}: ${error.message}`,
    );
  }

  if (!updatedRows || updatedRows.length === 0) {
    // Claim not found or not in 'active' state — log for investigation
    console.warn(
      `[payment_intent.succeeded] No active claim found for claim_id=${claimId} ` +
      `(PI ${pi.id}). Claim may have been concurrently updated.`,
    );
    return;
  }

  console.log(
    `[payment_intent.succeeded] Claim ${claimId} payment confirmed. ` +
    `PI ${pi.id} | Amount: ${(pi.amount / 100).toFixed(2)} ${pi.currency.toUpperCase()}`,
  );
}

// -----------------------------------------------------------------------------

/**
 * payment_intent.payment_failed
 *
 * Fired when a payment attempt fails (card declined, insufficient funds, etc.).
 * Marks the claim as 'failed'. The DB trigger `on_claim_cancelled_restore`
 * automatically restores drop_bottles.quantity_remaining.
 */
async function handlePaymentIntentFailed(
  event: Stripe.Event,
  supabase: ReturnType<typeof createClient>,
): Promise<void> {
  const pi = event.data.object as Stripe.PaymentIntent;

  if (pi.metadata?.burbo_type !== 'holding_fee') return;

  const claimId = pi.metadata?.claim_id;
  if (!claimId) {
    console.error(`[payment_intent.payment_failed] PI ${pi.id} missing claim_id metadata`);
    return;
  }

  const failureReason =
    pi.last_payment_error?.message ?? pi.last_payment_error?.code ?? 'unknown';

  const { error } = await supabase
    .from('claims')
    .update({ status: 'failed' })
    .eq('id', claimId)
    .eq('status', 'active');

  if (error) {
    throw new StripeError(
      `Failed to mark claim ${claimId} as failed: ${error.message}`,
    );
  }

  console.log(
    `[payment_intent.payment_failed] Claim ${claimId} marked failed. ` +
    `PI ${pi.id} | Reason: ${failureReason}`,
  );
}

// -----------------------------------------------------------------------------

/**
 * charge.dispute.created
 *
 * Fired when a customer initiates a chargeback.
 * We cannot automatically resolve disputes, but we can:
 *   1. Log the dispute for ops review.
 *   2. Freeze the claim so the customer cannot attempt pickup during a dispute.
 *
 * NOTE: Disputes on 'expired' claims (non-refundable holding fees) must be
 * handled manually with Stripe evidence submission. Consider building an
 * internal alert (Slack, email) here.
 */
async function handleDisputeCreated(
  event: Stripe.Event,
  supabase: ReturnType<typeof createClient>,
): Promise<void> {
  const dispute = event.data.object as Stripe.Dispute;
  const charge  = dispute.charge as string; // charge ID
  const piId    = dispute.payment_intent as string | null;

  console.error(
    `[charge.dispute.created] ⚠️  Dispute ${dispute.id} created. ` +
    `Charge: ${charge} | PI: ${piId ?? 'n/a'} | ` +
    `Amount: $${(dispute.amount / 100).toFixed(2)} | ` +
    `Reason: ${dispute.reason}`,
  );

  if (!piId) return;

  // Find the claim associated with this PaymentIntent
  const { data: claim, error } = await supabase
    .from('claims')
    .select('id, status, customer_id, store_id')
    .eq('stripe_payment_intent_id', piId)
    .maybeSingle();

  if (error) {
    console.error(`[charge.dispute.created] DB lookup failed: ${error.message}`);
    return;
  }

  if (!claim) {
    console.warn(`[charge.dispute.created] No claim found for PI ${piId}`);
    return;
  }

  console.error(
    `[charge.dispute.created] Claim ${claim.id} (status: ${claim.status}) ` +
    `is under dispute. Customer: ${claim.customer_id} | Store: ${claim.store_id}. ` +
    `Manual review required.`,
  );

  // TODO: Integrate with your alerting system (Slack/PagerDuty/email) here.
  // Example: await sendSlackAlert({ disputeId: dispute.id, claimId: claim.id })
}

// -----------------------------------------------------------------------------

/**
 * account.updated  (Stripe Connect)
 *
 * Fired when a connected account's capabilities or verification status changes.
 * Syncs the store's verification_status in our DB so the app can reflect it
 * (e.g., show a "store pending approval" banner or unlock drop creation).
 */
async function handleConnectAccountUpdated(
  event: Stripe.Event,
  supabase: ReturnType<typeof createClient>,
): Promise<void> {
  const account = event.data.object as Stripe.Account;

  // Determine Burbo-side verification status from Stripe capabilities
  let verificationStatus: 'approved' | 'pending' | 'rejected';

  if (account.charges_enabled && account.payouts_enabled) {
    verificationStatus = 'approved';
  } else if (
    account.requirements?.disabled_reason &&
    account.requirements.disabled_reason !== 'pending_verification'
  ) {
    verificationStatus = 'rejected';
  } else {
    verificationStatus = 'pending';
  }

  const { error } = await supabase
    .from('stores')
    .update({ verification_status: verificationStatus })
    .eq('stripe_account_id', account.id);

  if (error) {
    throw new StripeError(
      `Failed to update verification_status for Connect account ${account.id}: ${error.message}`,
    );
  }

  console.log(
    `[account.updated] Connect account ${account.id} → ` +
    `verification_status: ${verificationStatus}`,
  );
}

// =============================================================================
// Response helpers
// =============================================================================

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
