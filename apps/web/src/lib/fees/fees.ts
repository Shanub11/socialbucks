// apps/web/src/lib/fees/fees.ts
//
// Pure BigInt fee math. This module computes only the fee amount for a base
// amount and a rate in basis points. How the fee is applied (added on top or
// deducted) and which base amount each side's fee is computed on are decided
// elsewhere. Rounding is half-up to the nearest minor unit.

import { FEE_BPS_DENOMINATOR, FEE_RATES_BPS } from './config';

export class FeeError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'FeeError';
  }
}

/** Throws FeeError unless feeBps is a bigint between 0 and FEE_BPS_DENOMINATOR inclusive. */
export function assertValidFeeBps(feeBps: bigint): void {
  if (typeof feeBps !== 'bigint') {
    throw new FeeError(`Fee basis points must be a bigint, got ${typeof feeBps}`);
  }
  if (feeBps < 0n || feeBps > FEE_BPS_DENOMINATOR) {
    throw new FeeError(
      `Fee basis points must be between 0 and ${FEE_BPS_DENOMINATOR}, got ${feeBps}`,
    );
  }
}

/** Returns the fee in minor units for baseMinor at feeBps, rounded half-up. */
export function computeFeeMinor(baseMinor: bigint, feeBps: bigint): bigint {
  if (typeof baseMinor !== 'bigint') {
    throw new FeeError(`Base minor units must be a bigint, got ${typeof baseMinor}`);
  }
  if (baseMinor < 0n) {
    throw new FeeError(`Base minor units must be >= 0, got ${baseMinor}`);
  }
  assertValidFeeBps(feeBps);
  return (baseMinor * feeBps + FEE_BPS_DENOMINATOR / 2n) / FEE_BPS_DENOMINATOR;
}

/** Returns the brand-side fee in minor units, defaulting to the brand rate. */
export function computeBrandFeeMinor(
  baseMinor: bigint,
  feeBps: bigint = FEE_RATES_BPS.brand,
): bigint {
  return computeFeeMinor(baseMinor, feeBps);
}

/** Returns the creator-side fee in minor units, defaulting to the creator rate. */
export function computeCreatorFeeMinor(
  baseMinor: bigint,
  feeBps: bigint = FEE_RATES_BPS.creator,
): bigint {
  return computeFeeMinor(baseMinor, feeBps);
}
