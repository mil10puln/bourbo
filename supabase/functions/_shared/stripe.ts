/**
 * supabase/functions/_shared/stripe.ts
 *
 * Deno-compatible port of lib/stripe.ts for Supabase Edge Functions.
 * Imports via npm: specifier — no install step needed in Deno.
 *
 * Usage in an Edge Function:
 *   import { createStripeClient, createHoldingFeePayment, ... }
 *     from '../_shared/stripe.ts';
 */

// deno-lint-ignore-file no-explicit-any
import Stripe from 'npm:stripe@17';
import type { SupabaseClient } from 'npm:@supabase/supabase-js@2';

// ─── Fee schedule ─────────────────────────────────────────────────────────────

export const HOLDING_FEE_RATE       = 0.05;
export const STORE_SHARE_RATE       = 0.025;
export const PLATFORM_FEE_RATE      = 0.025;
export const MIN_BOTTLE_PRICE_CENTS = Math.ceil(50 / HOLDING_FEE_RATE); // 1000¢ = $10.00

// ─── Types ────────────────────────────────────────────────────────────────────

export interface CreateHoldingFeeParams {
  stripeCustomerId: string;
  bottlePriceCents: number;
  storeStripeAccountId: string;
  metadata: {
    claimId: string;
    customerId: string;
    storeId: string;
    dropBottleId: string;
  };
}

export interface CreateHoldingFeeResult {
  paymentIntentId: string;
  clientSecret: string;
  holdingFeeAmountCents: number;
}

export interface PickupSplitResult {
  transferId: string;
  storeAmountCents: number;
  platformAmountCents: number;
}

interface ClaimWithRelations {
  id: string;
  status: string;
  stripe_payment_intent_id: string | null;
  store_id: string;
  drop_bottle: { price: number };
  store: { stripe_account_id: string | null };
}

// ─── createHoldingFeePayment ──────────────────────────────────────────────────

export async function createHoldingFeePayment(
  stripe: Stripe,
  params: CreateHoldingFeeParams,
): Promise<CreateHoldingFeeResult> {
  const { stripeCustomerId, bottlePriceCents, storeStripeAccountId, metadata } = params;

  if (bottlePriceCents < MIN_BOTTLE_PRICE_CENTS) {
    throw new StripeError(
      `Bottle price ${bottlePriceCents}¢ is below the ` +
      `$${(MIN_BOTTLE_PRICE_CENTS / 100).toFixed(2)} minimum.`,
    );
  }

  const holdingFeeAmountCents = Math.round(bottlePriceCents * HOLDING_FEE_RATE);

  let paymentIntent: Stripe.PaymentIntent;
  try {
    paymentIntent = await stripe.paymentIntents.create({
      amount:         holdingFeeAmountCents,
      currency:       'usd',
      customer:       stripeCustomerId,
      on_behalf_of:   storeStripeAccountId,
      automatic_payment_methods: { enabled: true },
      description:    `Burbo holding fee — claim ${metadata.claimId}`,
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
    clientSecret:    paymentIntent.client_secret,
    holdingFeeAmountCents,
  };
}

// ─── confirmPickupAndSplit ─────────────────────────────────────────────────────

export async function confirmPickupAndSplit(
  stripe: Stripe,
  supabase: SupabaseClient,
  claimId: string,
): Promise<PickupSplitResult> {
  const { data: claim, error: fetchError } = await supabase
    .from('claims')
    .select(`
      id, status, stripe_payment_intent_id, store_id,
      drop_bottle:drop_bottles ( price ),
      store:stores ( stripe_account_id )
    `)
    .eq('id', claimId)
    .single<ClaimWithRelations>();

  if (fetchError || !claim) {
    throw new StripeError(`Claim ${claimId} not found: ${fetchError?.message ?? 'unknown'}`);
  }

  guardStatus(claim.status, ['active'], claimId);

  const bottlePriceCents = toCents((claim.drop_bottle as any).price as number);
  const storeAccountId   = (claim.store as any).stripe_account_id as string | null;
  const paymentIntentId  = claim.stripe_payment_intent_id;

  if (!storeAccountId) {
    throw new StripeError(
      `Store for claim ${claimId} has no Stripe Connect account. ` +
      `Complete store onboarding before confirming pickup.`,
    );
  }
  if (!paymentIntentId) {
    throw new StripeError(`Claim ${claimId} is missing stripe_payment_intent_id`);
  }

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
      `PaymentIntent ${paymentIntentId} status is '${paymentIntent.status}', ` +
      `expected 'succeeded'.`,
    );
  }

  const charge = paymentIntent.latest_charge as Stripe.Charge | null;
  if (!charge?.id) {
    throw new StripeError(`No charge found on PaymentIntent ${paymentIntentId}`);
  }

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
    throw new StripeError(`Failed to create Transfer for claim ${claimId}`, err);
  }

  const { error: updateError } = await supabase
    .from('claims')
    .update({ status: 'picked_up', picked_up_at: new Date().toISOString() })
    .eq('id', claimId)
    .eq('status', 'active');

  if (updateError) {
    throw new StripeError(
      `Transfer ${transfer.id} succeeded but DB update failed for claim ${claimId}: ` +
      `${updateError.message}. Reconcile manually.`,
    );
  }

  return { transferId: transfer.id, storeAmountCents, platformAmountCents };
}

// ─── expireClaim ──────────────────────────────────────────────────────────────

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
          console.error(`[expireClaim] Could not cancel PI ${claim.stripe_payment_intent_id}:`, err);
        }
      }
      newStatus = 'failed';
    }
  }

  const { error: updateError } = await supabase
    .from('claims')
    .update({ status: newStatus })
    .eq('id', claimId)
    .eq('status', 'active');

  if (updateError) {
    throw new StripeError(
      `Failed to update claim ${claimId} to '${newStatus}': ${updateError.message}`,
    );
  }

  return { status: newStatus, refunded: false };
}

// ─── Factory ──────────────────────────────────────────────────────────────────

export function createStripeClient(secretKey: string): Stripe {
  return new Stripe(secretKey, {
    apiVersion: '2024-06-20',
    maxNetworkRetries: 2,
  });
}

// ─── Shared error class ───────────────────────────────────────────────────────

export class StripeError extends Error {
  constructor(message: string, public readonly cause?: unknown) {
    super(message);
    this.name = 'StripeError';

    if (
      cause !== null &&
      typeof cause === 'object' &&
      'code' in cause &&
      'message' in cause
    ) {
      this.message = `${message}: [${(cause as any).code}] ${(cause as any).message}`;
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
      `Claim ${claimId} has status '${actual}', expected: ${allowed.join(', ')}.`,
    );
  }
}
