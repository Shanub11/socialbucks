// apps/web/src/lib/fees/amounts.ts
//
// Pure BigInt money breakdowns built on computeFeeMinor: what a brand is charged
// to fund one slot, what a creator keeps from one payout, and how a brand's
// cancellation of an accepted slot is split. Every amount is in minor units
// (paise or cents), never a float, and every breakdown conserves money: the
// parts always add up to the whole. This module reads and writes nothing and
// moves no money. Tax is not modelled here.

import { CANCELLATION_CHARGE_RATES_BPS, FEE_BPS_DENOMINATOR, FEE_RATES_BPS } from './config';
import { FeeError, assertValidFeeBps, computeFeeMinor } from './fees';

export interface CancellationChargeRatesBps {
  readonly platform: bigint;
  readonly creator: bigint;
}

export interface SlotFundingBreakdown {
  readonly escrowMinor: bigint;
  readonly brandFeeMinor: bigint;
  readonly totalChargedMinor: bigint;
}

export interface CreatorPayoutBreakdown {
  readonly grossMinor: bigint;
  readonly feeMinor: bigint;
  readonly netMinor: bigint;
}

export interface CancellationChargeBreakdown {
  readonly platformMinor: bigint;
  readonly creatorMinor: bigint;
  readonly totalMinor: bigint;
}

export interface AcceptedSlotCancellationBreakdown extends CancellationChargeBreakdown {
  readonly escrowMinor: bigint;
  readonly brandFeeMinor: bigint;
  readonly refundToBrandMinor: bigint;
}

function assertMinorAmount(name: string, value: bigint): void {
  if (typeof value !== 'bigint') {
    throw new FeeError(`${name} must be a bigint, got ${typeof value}`);
  }
  if (value < 0n) {
    throw new FeeError(`${name} must be >= 0, got ${value}`);
  }
}

function assertFeeNotAboveEscrow(escrowMinor: bigint, brandFeeMinor: bigint): void {
  assertMinorAmount('escrowMinor', escrowMinor);
  assertMinorAmount('brandFeeMinor', brandFeeMinor);
  if (brandFeeMinor > escrowMinor) {
    throw new FeeError(
      `brandFeeMinor ${brandFeeMinor} must not exceed escrowMinor ${escrowMinor}`,
    );
  }
}

/** What a brand is charged to fund one slot: the escrow plus its per-slot brand fee. */
export function computeSlotFunding(
  escrowMinor: bigint,
  brandFeeBps: bigint = FEE_RATES_BPS.brand,
): SlotFundingBreakdown {
  const brandFeeMinor = computeFeeMinor(escrowMinor, brandFeeBps);
  return { escrowMinor, brandFeeMinor, totalChargedMinor: escrowMinor + brandFeeMinor };
}

/** Splits one creator payout into the platform fee and what the creator keeps. */
export function computeCreatorPayout(
  grossMinor: bigint,
  creatorFeeBps: bigint = FEE_RATES_BPS.creator,
): CreatorPayoutBreakdown {
  const feeMinor = computeFeeMinor(grossMinor, creatorFeeBps);
  return { grossMinor, feeMinor, netMinor: grossMinor - feeMinor };
}

/** The charge when a brand cancels an accepted slot, split into platform and creator shares. */
export function computeCancellationCharge(
  escrowMinor: bigint,
  rates: CancellationChargeRatesBps = CANCELLATION_CHARGE_RATES_BPS,
): CancellationChargeBreakdown {
  assertValidFeeBps(rates.platform);
  assertValidFeeBps(rates.creator);
  if (rates.platform + rates.creator > FEE_BPS_DENOMINATOR) {
    throw new FeeError(
      `Cancellation charge rates must total at most ${FEE_BPS_DENOMINATOR} basis points, got ${rates.platform + rates.creator}`,
    );
  }
  const platformMinor = computeFeeMinor(escrowMinor, rates.platform);
  const creatorMinor = computeFeeMinor(escrowMinor, rates.creator);
  const totalMinor = platformMinor + creatorMinor;
  if (totalMinor > escrowMinor) {
    throw new FeeError(`Cancellation charge ${totalMinor} must not exceed escrowMinor ${escrowMinor}`);
  }
  return { platformMinor, creatorMinor, totalMinor };
}

/** A brand cancelling an accepted slot: the charge is deducted and the rest, including the brand fee, is refunded. */
export function computeAcceptedSlotCancellation(
  escrowMinor: bigint,
  brandFeeMinor: bigint,
  rates: CancellationChargeRatesBps = CANCELLATION_CHARGE_RATES_BPS,
): AcceptedSlotCancellationBreakdown {
  assertFeeNotAboveEscrow(escrowMinor, brandFeeMinor);
  const charge = computeCancellationCharge(escrowMinor, rates);
  const refundToBrandMinor = escrowMinor + brandFeeMinor - charge.totalMinor;
  return { ...charge, escrowMinor, brandFeeMinor, refundToBrandMinor };
}

/** The refund when a slot closes without a brand-caused charge: the escrow plus the brand fee. */
export function computeFullSlotRefund(escrowMinor: bigint, brandFeeMinor: bigint): bigint {
  assertFeeNotAboveEscrow(escrowMinor, brandFeeMinor);
  return escrowMinor + brandFeeMinor;
}
