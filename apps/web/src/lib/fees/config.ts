// apps/web/src/lib/fees/config.ts
//
// PROVISIONAL rates: the platform currently charges 2% per side (brand and
// creator). These numbers are placeholders only - the owner has not decided
// the final fee model, so the owner decides the final values. This file is the
// ONLY place to change the rates; the pinned test "provisional default is 2%
// per side" in fees.test.ts changes with them.

/** Basis points denominator: 10000 bps = 100%. */
export const FEE_BPS_DENOMINATOR = 10000n;

/** Provisional per-side platform fee rates in basis points (200n = 2%). */
export const FEE_RATES_BPS = { brand: 200n, creator: 200n } as const;
