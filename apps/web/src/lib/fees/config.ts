// apps/web/src/lib/fees/config.ts
//
// PROVISIONAL rates: the platform currently charges 2% per side (brand and
// creator), and a brand that cancels a slot the creator has already accepted
// pays a cancellation charge of 10% of that slot's escrow, split 5% to the
// platform and 5% to the creator. These numbers are placeholders only - the
// owner has not decided the final fee model, so the owner decides the final
// values. This file is the ONLY place to change the rates; the pinned tests
// "provisional default is 2% per side" (fees.test.ts) and "provisional
// cancellation charge is 5% platform and 5% creator" (amounts.test.ts) change
// with them.

/** Basis points denominator: 10000 bps = 100%. */
export const FEE_BPS_DENOMINATOR = 10000n;

/** Provisional per-side platform fee rates in basis points (200n = 2%). */
export const FEE_RATES_BPS = { brand: 200n, creator: 200n } as const;

/**
 * Provisional cancellation charge rates, in basis points of the cancelled
 * slot's escrow amount (500n = 5% each, 10% in total). The platform share stays
 * with the platform; the creator share is paid to the creator.
 */
export const CANCELLATION_CHARGE_RATES_BPS = { platform: 500n, creator: 500n } as const;
