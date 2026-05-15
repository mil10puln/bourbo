/**
 * lib/stripe.ts — Burbo server-side Stripe utilities (Node.js)
 *
 * Implements the three-stage holding fee payment flow:
 *   1. CLAIM    → charge customer 5% of bottle price (holding fee)
 *   2. PICKUP   → transfer 2.5% to store, platform retains 2.5%
 *   3. EXPIRY   → holding fee is non-refundable; platform keeps 5%
 *
 * Architecture: "separate charges + transfers" via Stripe Connect.
 * The PaymentIntent uses `on_behalf_of` to associate the charge with the
 * store's Connect account (statement descriptor, dispute ownership, tax),
 * while funds remain on the platform until pickup is confirmed. A separate
 * Transfer releases the store's share only on successful pickup.
 *
 * ⚠️  SERVER-SIDE ONLY — never import this from React Native / client code.
 *     Supabase Edge Functions (Deno) use supabase/functions/_shared/stripe.ts.
 */

import Stripe from 'stripe';
import type { SupabaseClient } from '@supabase/supabase-js';

// ─── Fee schedule ─────────────────────────────────────────────────────────────

/** 5% of bottle price charged to the customer at claim time. */
export const HOLDING_FEE_RATE = 0.05;
/** 2.5% transferred to the store's Connect account on confirmed pickup. */
export const STORE_SHARE_RATE = 0.025;
/** 2.5% retained by the Burbo platform (no Stripe action needed). */
export const PLATFORM_FEE_RATE = 0.025;
/** Minimum bottle price so the holding fee clears Stripe's $0.50 floor. */
export const MIN_BOTTLE_PRICE_CENTS = Math.ceil(50 / HOLDING_FEE_RATE); // $10.00

// ─── Types ────────────────────────────────────────────────────────────────────

export interface CreateHoldingFeeParams {
  /** Customer's Stripe Customer ID (cus_xxx). */
  stripeCustomerId: string;
  /** Full bottle price in cents (e.g. 4500 = $45.00). */
  bottlePriceCents: number;
  /** Store's Stripe Connect account ID (acct_xxx). */
  storeStripeAccountId: string;
  /** App-level identifiers stored in PaymentIntent metadata. */
  metadata: {
    claimId: string;     // Pre-generated UUID — used to correlate the webhook event
    customerId: string;  // Burbo users.id
    storeId: string;     // Burbo stores.id
    dropBottleId: string; // Burbo drop_bottles.id
  };
}

export interface CreateHoldingFeeResult {
  paymentIntentId: string;
  /** Pass to the Stripe React Native SDK to present the payment sheet. */
  clientSecret: string;
  holdingFeeAmountCents: number;
}

export interface PickupSplitResult {
  /** Stripe Transfer ID for the store's payout. */
  transferId: string;
  /** Amount (cents) transferred to the store (2.5% of bottle price). */
  storeAmountCents: number;
  /** Amount (cents) retained by the platform (2.5% of bottle price). */
  platformAmountCents: number;
}

// Internal DB row shape returned from Supabase select
interface ClaimWithRelations {
  id: string;
  status: string;
  stripe_payment_intent_id: string | null;
  store_id: string;
  drop_bottle: { price: number };
  store: { stripe_account_id: string | null };
}

// ─── createHoldingFeePayment ──────────────────────────────────────────────────

/**
 * Creates a Stripe PaymentIntent for the 5% holding fee.
 *
 * Call this from a server-side edge function (see supabase/functions/create-holding-fee).
 * The claim record must be created in the DB *before* calling this function so
 * that the webhook handler can always find the claim by claimId metadata.
 *
 * Returns `clientSecret` to pass to the Stripe React Native payment sheet.
 */
export async function createHoldingFeePayment(
  stripe: Stripe,
  params: CreateHoldingFeeParams,
): Promise<CreateHoldingFeeResult> {
  const { stripeCustomerId, bottlePriceCents, storeStripeAccountId, metadata } = params;

  if (bottlePriceCents < MIN_BOTTLE_PRICE_CENTS) {
    throw new StripeError(
      `Bottle price ${bottlePriceCents}¢ is below the $${(MIN_BOTTLE_PRICE_CENTS / 100).toFixed(2)} ` +
      `minimum required to meet Stripe's $0.50 charge floor.`,
    );
  }

  const holdingFeeAmountCents = Math.round(bottlePriceCents * HOLDING_FEE_RATE);

  let paymentIntent: Stripe.PaymentIntent;
  try {
    paymentIntent = await stripe.paymentIntents.create({
      amount: holdingFeeAmountCents,
      currency: 'usd',
      customer: stripeCustomerId,
      // Associate the charge with the store's Connect account for statement
      // descriptor, dispute ownership, and tax reporting — without transferring
      // funds to the connected account at this stage.
      on_behalf_of: storeStripeAccountId,
      automatic_payment_methods: { enabled: true },
      description: `Burbo holding fee — claim ${metadata.claimId}`,
      statement_descriptor_suffix: 'BURBO HOLD',
      metadata: {
        burbo_type:               'holding_fee',
        bottle_price_cents:       String(bottlePriceCents),
        store_stripe_account_id:  storeStripeAccountId,
        claim_id:                 metadata.claimId,
        customer_id:              metadata.customerId,
        store_id:                 metadata.storeId,
        drop_bottle_id:           metadata.dropBottleId,
      },
    });
  } catch (err) {
    throw new StripeError('Failed to create PaymentIntent', err);
  }

  if (!paymentIntent.client_secret) {
    throw new StripeError('Stripe returned a PaymentIntent without a client_secret');
  }

  return {
    paymentIntentId: paymentIntent.id,
    clientSecret: paymentIntent.client_secret,
    holdingFeeAmountCents,
  };
}

// ─── confirmPickupAndSplit ─────────────────────────────────────────────────────

/**
 * Confirms a customer pickup and releases the store's share of the holding fee.
 *
 * Called by the store pickup edge function after QR scan verification.
 *
 * Flow:
 *  1. Validates claim is 'active' and the PaymentIntent succeeded.
 *  2. Creates a Stripe Transfer of 2.5% to the store's Connect account.
 *     `source_transaction` ties the transfer to the original charge for
 *     balance verification and reconciliation.
 *  3. Platform retains its 2.5% — no further Stripe action required.
 *  4. Updates claim status → 'picked_up' with optimistic concurrency lock.
 *
 * Requires a Supabase **service-role** client to bypass RLS.
 * If the Transfer succeeds but the DB update fails, the transferId is included
 * in the thrown error so the payment can be reconciled manually.
 */
export async function confirmPickupAndSplit(
  stripe: Stripe,
  supabase: SupabaseClient,
  claimId: string,
): Promise<PickupSplitResult> {
  // ── 1. Fetch claim ──────────────────────────────────────────────────────────
  const { data: claim, error: fetchError } = await supabase
    .from('claims')
    .select(`
      id,
      status,
      stripe_payment_intent_id,
      store_id,
      drop_bottle:drop_bottles ( price ),
      store:stores ( stripe_account_id )
    `)
    .eq('id', claimId)
    .single<ClaimWithRelations>();

  if (fetchError || !claim) {
    throw new StripeError(`Claim ${claimId} not found: ${fetchError?.message ?? 'unknown'}`);
  }

  guardStatus(claim.status, ['active'], claimId);

  const bottlePriceCents = toCents(claim.drop_bottle.price);
  const storeAccountId   = claim.store.stripe_account_id;
  const paymentIntentId  = claim.stripe_payment_intent_id;

  if (!storeAccountId) {
    throw new StripeError(
      `Store for claim ${claimId} has no Stripe Connect account. ` +
      `The store owner must complete Connect onboarding before pickup can be confirmed.`,
    );
  }
  if (!paymentIntentId) {
    throw new StripeError(
      `Claim ${claimId} is missing stripe_payment_intent_id — ` +
      `payment may not have been confirmed yet.`,
    );
  }

  // ── 2. Retrieve the PaymentIntent and its underlying Charge ────────────────
  let paymentIntent: Stripe.PaymentIntent;
  try {
    paymentIntent = await stripe.paymentIntents.retrieve(paymentIntentId, {
      expand: ['latest_charge'],
    });
  } catch (err) {
    throw new StripeError(`Failed to retrieve PaymentIntent ${paymentIntentId}`, err);
  }

  if (paymentIntent.status !== 'succeeded') {
    throw new StripeError(
      `PaymentIntent ${paymentIntentId} has status '${paymentIntent.status}', ` +
      `expected 'succeeded'. Cannot split an uncaptured payment.`,
    );
  }

  const charge = paymentIntent.latest_charge as Stripe.Charge | null;
  if (!charge?.id) {
    throw new StripeError(
      `No charge found on PaymentIntent ${paymentIntentId}. ` +
      `Cannot create source_transaction Transfer without a charge ID.`,
    );
  }

  // ── 3. Transfer store's 2.5% share ─────────────────────────────────────────
  // Using source_transaction (the charge ID) ensures:
  //   a) The transfer is linked to the charge for reconciliation.
  //   b) Stripe verifies the platform has sufficient balance from that charge.
  //   c) The transfer is visible on the store's Connect dashboard.
  const storeAmountCents    = Math.round(bottlePriceCents * STORE_SHARE_RATE);
  const platformAmountCents = Math.round(bottlePriceCents * PLATFORM_FEE_RATE);

  let transfer: Stripe.Transfer;
  try {
    transfer = await stripe.transfers.create({
      amount:             storeAmountCents,
      currency:           'usd',
      destination:        storeAccountId,
      source_transaction: charge.id,
      description:        `Burbo pickup payout — claim ${claimId}`,
      metadata: {
        burbo_type:              'pickup_payout',
        claim_id:                claimId,
        bottle_price_cents:      String(bottlePriceCents),
        platform_retained_cents: String(platformAmountCents),
        original_charge_id:      charge.id,
      },
    });
  } catch (err) {
    throw new StripeError(
      `Failed to create Transfer for claim ${claimId}`,
      err,
    );
  }

  // ── 4. Update claim status (optimistic lock on status = 'active') ──────────
  const { error: updateError } = await supabase
    .from('claims')
    .update({
      status:       'picked_up',
      picked_up_at: new Date().toISOString(),
    })
    .eq('id', claimId)
    .eq('status', 'active');

  if (updateError) {
    // The Stripe Transfer already landed — include transfer ID so ops can
    // reconcile the mismatch between Stripe and the DB.
    throw new StripeError(
      `Transfer ${transfer.id} succeeded but DB update failed for claim ${claimId}: ` +
      `${updateError.message}. Reconcile manually.`,
    );
  }

  return { transferId: transfer.id, storeAmountCents, platformAmountCents };
}

// ─── expireClaim ──────────────────────────────────────────────────────────────

/**
 * Expires an active claim. The holding fee is NON-REFUNDABLE.
 *
 * Two outcomes depending on whether the customer actually paid:
 *
 *   • PaymentIntent succeeded  → mark claim 'expired', platform keeps the 5%.
 *     No Stripe refund is issued.
 *
 *   • PaymentIntent not captured → cancel the PI (customer is not charged),
 *     mark claim 'failed' instead of 'expired'.
 *
 * Idempotent: calling on an already-expired or failed claim is a no-op.
 *
 * The DB trigger `on_claim_cancelled_restore` automatically increments
 * drop_bottles.quantity_remaining when status changes to 'expired' or 'failed'.
 *
 * Requires a Supabase **service-role** client to bypass RLS.
 */
export async function expireClaim(
  stripe: Stripe,
  supabase: SupabaseClient,
  claimId: string,
): Promise<{ status: 'expired' | 'failed'; refunded: false }> {
  const { data: claim, error: fetchError } = await supabase
    .from('claims')
    .select('id, status, stripe_payment_intent_id')
    .eq('id', claimId)
    .single<Pick<ClaimWithRelations, 'id' | 'status' | 'stripe_payment_intent_id'>>();

  if (fetchError || !claim) {
    throw new StripeError(`Claim ${claimId} not found: ${fetchError?.message ?? 'unknown'}`);
  }

  // Idempotency — already in a terminal state
  if (claim.status === 'expired' || claim.status === 'failed') {
    return { status: claim.status, refunded: false };
  }

  guardStatus(claim.status, ['active'], claimId);

  let newStatus: 'expired' | 'failed' = 'expired';

  if (claim.stripe_payment_intent_id) {
    let pi: Stripe.PaymentIntent;
    try {
      pi = await stripe.paymentIntents.retrieve(claim.stripe_payment_intent_id);
    } catch (err) {
      throw new StripeError(
        `Failed to retrieve PaymentIntent ${claim.stripe_payment_intent_id}`,
        err,
      );
    }

    if (pi.status !== 'succeeded') {
      // Customer was never charged — cancel the authorization so the hold on
      // their card is released, then mark as 'failed' (not 'expired').
      const cancellable: Stripe.PaymentIntent.Status[] = [
        'requires_payment_method',
        'requires_confirmation',
        'requires_action',
        'processing',
        'requires_capture',
      ];

      if (cancellable.includes(pi.status)) {
        try {
          await stripe.paymentIntents.cancel(claim.stripe_payment_intent_id, {
            cancellation_reason: 'abandoned',
          });
        } catch (err) {
          // Non-fatal: PI may have transitioned; proceed to mark claim failed.
          console.error(
            `[expireClaim] Could not cancel PaymentIntent ${claim.stripe_payment_intent_id}:`,
            err,
          );
        }
      }

      newStatus = 'failed';
    }
    // pi.status === 'succeeded' → customer was charged; fee is non-refundable;
    // fall through to set newStatus = 'expired'.
  }

  const { error: updateError } = await supabase
    .from('claims')
    .update({ status: newStatus })
    .eq('id', claimId)
    .eq('status', 'active'); // Optimistic concurrency — no-op if already changed

  if (updateError) {
    throw new StripeError(
      `Failed to update claim ${claimId} to '${newStatus}': ${updateError.message}`,
    );
  }

  return { status: newStatus, refunded: false };
}

// ─── Factory ──────────────────────────────────────────────────────────────────

/**
 * Creates a configured Stripe client.
 * In Supabase Edge Functions: `createStripeClient(Deno.env.get('STRIPE_SECRET_KEY')!)`
 */
export function createStripeClient(secretKey: string): Stripe {
  return new Stripe(secretKey, {
    apiVersion: '2024-06-20',
    typescript: true,
    maxNetworkRetries: 2,
  });
}

// ─── Shared error class ───────────────────────────────────────────────────────

export class StripeError extends Error {
  constructor(
    message: string,
    public readonly cause?: unknown,
  ) {
    super(message);
    this.name = 'StripeError';

    // Surface nested Stripe API errors clearly in logs
    if (cause instanceof Stripe.errors.StripeError) {
      this.message = `${message}: [${cause.code}] ${cause.message}`;
    }
  }
}

// ─── Private helpers ──────────────────────────────────────────────────────────

function toCents(dollars: number): number {
  return Math.round(dollars * 100);
}

function guardStatus(actual: string, allowed: string[], claimId: string): void {
  if (!allowed.includes(actual)) {
    throw new StripeError(
      `Claim ${claimId} has status '${actual}', ` +
      `expected one of: ${allowed.join(', ')}.`,
    );
  }
}
