// apps/web/src/lib/fees/amounts.test.ts
//
// Tests for amounts.ts and the cancellation rates in config.ts - pure BigInt
// money breakdowns. No mocked DB, no expect(true) assertions.

import { describe, it, expect, vi, beforeEach } from 'vitest';
import {
  CANCELLATION_CHARGE_RATES_BPS,
  FEE_BPS_DENOMINATOR,
  FEE_RATES_BPS,
} from './config';
import { FeeError, assertValidFeeBps, computeFeeMinor } from './fees';
import {
  computeAcceptedSlotCancellation,
  computeCancellationCharge,
  computeCreatorPayout,
  computeFullSlotRefund,
  computeSlotFunding,
} from './amounts';

// ---------------------------------------------------------------------------
// config
// ---------------------------------------------------------------------------

describe('cancellation charge config', () => {
  it('exposes both rates as BigInt that pass validation', () => {
    expect(typeof CANCELLATION_CHARGE_RATES_BPS.platform).toBe('bigint');
    expect(typeof CANCELLATION_CHARGE_RATES_BPS.creator).toBe('bigint');
    expect(() => assertValidFeeBps(CANCELLATION_CHARGE_RATES_BPS.platform)).not.toThrow();
    expect(() => assertValidFeeBps(CANCELLATION_CHARGE_RATES_BPS.creator)).not.toThrow();
  });

  it('never charges more than the whole escrow in total', () => {
    expect(
      CANCELLATION_CHARGE_RATES_BPS.platform + CANCELLATION_CHARGE_RATES_BPS.creator <=
        FEE_BPS_DENOMINATOR,
    ).toBe(true);
  });

  it('provisional cancellation charge is 5% platform and 5% creator', () => {
    expect(CANCELLATION_CHARGE_RATES_BPS.platform).toBe(500n);
    expect(CANCELLATION_CHARGE_RATES_BPS.creator).toBe(500n);
  });
});

// ---------------------------------------------------------------------------
// computeSlotFunding
// ---------------------------------------------------------------------------

describe('computeSlotFunding', () => {
  it('adds the brand fee on top of the escrow', () => {
    // 10,000.00 in minor units -> 2% fee of 200.00 -> brand pays 10,200.00.
    expect(computeSlotFunding(1000000n)).toEqual({
      escrowMinor: 1000000n,
      brandFeeMinor: 20000n,
      totalChargedMinor: 1020000n,
    });
  });

  it('rounds the fee half-up per slot', () => {
    expect(computeSlotFunding(24n).brandFeeMinor).toBe(0n);
    expect(computeSlotFunding(25n).brandFeeMinor).toBe(1n);
    expect(computeSlotFunding(25n).totalChargedMinor).toBe(26n);
  });

  it('honours an explicit rate', () => {
    expect(computeSlotFunding(10000n, 300n).brandFeeMinor).toBe(300n);
    expect(computeSlotFunding(10000n, 0n).brandFeeMinor).toBe(0n);
  });

  it('handles the maximum DECIMAL(12,2) escrow in minor units', () => {
    expect(computeSlotFunding(999999999999n)).toEqual({
      escrowMinor: 999999999999n,
      brandFeeMinor: 20000000000n,
      totalChargedMinor: 1019999999999n,
    });
  });
});

// ---------------------------------------------------------------------------
// computeCreatorPayout
// ---------------------------------------------------------------------------

describe('computeCreatorPayout', () => {
  it('deducts the creator fee from the gross payout', () => {
    // 1,000.00 gross -> 2% fee of 20.00 -> creator keeps 980.00.
    expect(computeCreatorPayout(100000n)).toEqual({
      grossMinor: 100000n,
      feeMinor: 2000n,
      netMinor: 98000n,
    });
  });

  it('rounds the fee half-up and keeps the remainder for the creator', () => {
    expect(computeCreatorPayout(24n)).toEqual({ grossMinor: 24n, feeMinor: 0n, netMinor: 24n });
    expect(computeCreatorPayout(25n)).toEqual({ grossMinor: 25n, feeMinor: 1n, netMinor: 24n });
  });

  it('pays nothing and charges nothing for a zero payout', () => {
    expect(computeCreatorPayout(0n)).toEqual({ grossMinor: 0n, feeMinor: 0n, netMinor: 0n });
  });

  it('honours an explicit rate', () => {
    expect(computeCreatorPayout(10000n, 500n).feeMinor).toBe(500n);
    expect(computeCreatorPayout(10000n, 10000n).netMinor).toBe(0n);
  });
});

// ---------------------------------------------------------------------------
// computeCancellationCharge
// ---------------------------------------------------------------------------

describe('computeCancellationCharge', () => {
  it('charges 5% to the platform and 5% to the creator by default', () => {
    // 2,000.00 escrow -> 100.00 platform + 100.00 creator.
    expect(computeCancellationCharge(200000n)).toEqual({
      platformMinor: 10000n,
      creatorMinor: 10000n,
      totalMinor: 20000n,
    });
  });

  it('rounds each share half-up on its own', () => {
    expect(computeCancellationCharge(9n)).toEqual({
      platformMinor: 0n,
      creatorMinor: 0n,
      totalMinor: 0n,
    });
    expect(computeCancellationCharge(10n)).toEqual({
      platformMinor: 1n,
      creatorMinor: 1n,
      totalMinor: 2n,
    });
    expect(computeCancellationCharge(25n)).toEqual({
      platformMinor: 1n,
      creatorMinor: 1n,
      totalMinor: 2n,
    });
  });

  it('accepts uneven explicit rates', () => {
    expect(computeCancellationCharge(100000n, { platform: 200n, creator: 800n })).toEqual({
      platformMinor: 2000n,
      creatorMinor: 8000n,
      totalMinor: 10000n,
    });
  });

  it('handles the maximum DECIMAL(12,2) escrow in minor units', () => {
    expect(computeCancellationCharge(999999999999n)).toEqual({
      platformMinor: 50000000000n,
      creatorMinor: 50000000000n,
      totalMinor: 100000000000n,
    });
  });

  it('throws FeeError for invalid rates', () => {
    expect(() => computeCancellationCharge(1000n, { platform: -1n, creator: 500n })).toThrow(
      FeeError,
    );
    expect(() => computeCancellationCharge(1000n, { platform: 500n, creator: 10001n })).toThrow(
      FeeError,
    );
    expect(() =>
      computeCancellationCharge(1000n, {
        platform: 500 as unknown as bigint,
        creator: 500n,
      }),
    ).toThrow(FeeError);
  });

  it('throws FeeError when the rates total more than 100%', () => {
    expect(() => computeCancellationCharge(1000n, { platform: 6000n, creator: 5000n })).toThrow(
      FeeError,
    );
  });

  it('throws FeeError when rounding would push the charge above the escrow', () => {
    // 1 minor unit at 50% + 50%: each share rounds half-up to 1, total 2 > 1.
    expect(() => computeCancellationCharge(1n, { platform: 5000n, creator: 5000n })).toThrow(
      FeeError,
    );
  });

  it('throws FeeError for a negative or non-bigint escrow', () => {
    expect(() => computeCancellationCharge(-1n)).toThrow(FeeError);
    expect(() => computeCancellationCharge(100 as unknown as bigint)).toThrow(FeeError);
  });
});

// ---------------------------------------------------------------------------
// computeAcceptedSlotCancellation
// ---------------------------------------------------------------------------

describe('computeAcceptedSlotCancellation', () => {
  it('refunds the escrow and the brand fee minus the charge', () => {
    // escrow 2,000.00 + fee 40.00 = 2,040.00 held; charge 200.00; refund 1,840.00.
    expect(computeAcceptedSlotCancellation(200000n, 4000n)).toEqual({
      platformMinor: 10000n,
      creatorMinor: 10000n,
      totalMinor: 20000n,
      escrowMinor: 200000n,
      brandFeeMinor: 4000n,
      refundToBrandMinor: 184000n,
    });
  });

  it('works end to end with the funding fee for the same slot', () => {
    const funding = computeSlotFunding(200000n);
    const result = computeAcceptedSlotCancellation(funding.escrowMinor, funding.brandFeeMinor);
    expect(result.refundToBrandMinor).toBe(184000n);
    expect(result.platformMinor + result.creatorMinor + result.refundToBrandMinor).toBe(
      funding.totalChargedMinor,
    );
  });

  it('handles the maximum DECIMAL(12,2) escrow in minor units', () => {
    const funding = computeSlotFunding(999999999999n);
    const result = computeAcceptedSlotCancellation(funding.escrowMinor, funding.brandFeeMinor);
    expect(result.totalMinor).toBe(100000000000n);
    expect(result.refundToBrandMinor).toBe(919999999999n);
  });

  it('throws FeeError for invalid amounts', () => {
    expect(() => computeAcceptedSlotCancellation(-1n, 0n)).toThrow(FeeError);
    expect(() => computeAcceptedSlotCancellation(1000n, -1n)).toThrow(FeeError);
    expect(() => computeAcceptedSlotCancellation(100 as unknown as bigint, 0n)).toThrow(FeeError);
    expect(() => computeAcceptedSlotCancellation(1000n, 5 as unknown as bigint)).toThrow(FeeError);
  });

  it('throws FeeError when the brand fee exceeds the escrow (swapped arguments)', () => {
    expect(() => computeAcceptedSlotCancellation(4000n, 200000n)).toThrow(FeeError);
  });
});

// ---------------------------------------------------------------------------
// computeFullSlotRefund
// ---------------------------------------------------------------------------

describe('computeFullSlotRefund', () => {
  it('returns the escrow plus the brand fee', () => {
    expect(computeFullSlotRefund(200000n, 4000n)).toBe(204000n);
    expect(computeFullSlotRefund(0n, 0n)).toBe(0n);
  });

  it('equals what the brand was charged to fund the slot', () => {
    const funding = computeSlotFunding(123457n);
    expect(computeFullSlotRefund(funding.escrowMinor, funding.brandFeeMinor)).toBe(
      funding.totalChargedMinor,
    );
  });

  it('throws FeeError for invalid amounts', () => {
    expect(() => computeFullSlotRefund(-1n, 0n)).toThrow(FeeError);
    expect(() => computeFullSlotRefund(1000n, -1n)).toThrow(FeeError);
    expect(() => computeFullSlotRefund(1000n, 1001n)).toThrow(FeeError);
    expect(() => computeFullSlotRefund('1000' as unknown as bigint, 0n)).toThrow(FeeError);
  });
});

// ---------------------------------------------------------------------------
// conservation properties: the parts always add up to the whole
// ---------------------------------------------------------------------------

describe('money conservation', () => {
  const RATES = [0n, 1n, 50n, 200n, 250n, 1000n, 10000n];

  it('funding: total charged equals escrow plus fee, and the fee never exceeds the escrow', () => {
    for (const bps of RATES) {
      for (let escrow = 0n; escrow <= 2000n; escrow++) {
        const funding = computeSlotFunding(escrow, bps);
        expect(funding.totalChargedMinor).toBe(escrow + funding.brandFeeMinor);
        expect(funding.brandFeeMinor >= 0n).toBe(true);
        expect(funding.brandFeeMinor <= escrow).toBe(true);
      }
    }
  });

  it('payout: fee plus net equals gross, and neither is negative', () => {
    for (const bps of RATES) {
      for (let gross = 0n; gross <= 2000n; gross++) {
        const payout = computeCreatorPayout(gross, bps);
        expect(payout.feeMinor + payout.netMinor).toBe(gross);
        expect(payout.feeMinor >= 0n).toBe(true);
        expect(payout.netMinor >= 0n).toBe(true);
      }
    }
  });

  it('cancellation: platform plus creator plus refund equals what the brand paid', () => {
    for (let escrow = 0n; escrow <= 3000n; escrow++) {
      const funding = computeSlotFunding(escrow);
      const result = computeAcceptedSlotCancellation(funding.escrowMinor, funding.brandFeeMinor);
      expect(result.platformMinor + result.creatorMinor + result.refundToBrandMinor).toBe(
        funding.totalChargedMinor,
      );
      expect(result.totalMinor).toBe(result.platformMinor + result.creatorMinor);
      expect(result.platformMinor >= 0n).toBe(true);
      expect(result.creatorMinor >= 0n).toBe(true);
      expect(result.refundToBrandMinor >= 0n).toBe(true);
      expect(result.totalMinor <= escrow).toBe(true);
    }
  });

  it('cancellation charge never decreases as the escrow grows', () => {
    let previous = 0n;
    for (let escrow = 0n; escrow <= 3000n; escrow++) {
      const total = computeCancellationCharge(escrow).totalMinor;
      expect(total >= previous).toBe(true);
      previous = total;
    }
  });

  it('agrees with computeFeeMinor for each share', () => {
    for (let escrow = 0n; escrow <= 500n; escrow++) {
      const charge = computeCancellationCharge(escrow);
      expect(charge.platformMinor).toBe(
        computeFeeMinor(escrow, CANCELLATION_CHARGE_RATES_BPS.platform),
      );
      expect(charge.creatorMinor).toBe(
        computeFeeMinor(escrow, CANCELLATION_CHARGE_RATES_BPS.creator),
      );
    }
  });

  it('uses the default fee rates from config', () => {
    expect(computeSlotFunding(10000n).brandFeeMinor).toBe(computeFeeMinor(10000n, FEE_RATES_BPS.brand));
    expect(computeCreatorPayout(10000n).feeMinor).toBe(computeFeeMinor(10000n, FEE_RATES_BPS.creator));
  });
});

// ---------------------------------------------------------------------------
// each function reads the correct config field
//
// The mocked rates differ per side, so a function that read the wrong field
// would fail. Modules are reset afterwards.
// ---------------------------------------------------------------------------

describe('functions read the correct config field', () => {
  beforeEach(() => {
    vi.resetModules();
  });

  it('maps brand, creator, platform and creator-cancellation rates correctly', async () => {
    vi.resetModules();
    vi.doMock('./config', () => ({
      FEE_BPS_DENOMINATOR: 10000n,
      FEE_RATES_BPS: { brand: 100n, creator: 300n } as const,
      CANCELLATION_CHARGE_RATES_BPS: { platform: 700n, creator: 200n } as const,
    }));

    const amounts = await import('./amounts');

    expect(amounts.computeSlotFunding(10000n).brandFeeMinor).toBe(100n);
    expect(amounts.computeCreatorPayout(10000n).feeMinor).toBe(300n);
    const charge = amounts.computeCancellationCharge(10000n);
    expect(charge.platformMinor).toBe(700n);
    expect(charge.creatorMinor).toBe(200n);
    expect(amounts.computeAcceptedSlotCancellation(10000n, 100n).totalMinor).toBe(900n);

    vi.doUnmock('./config');
    vi.resetModules();
  });
});
