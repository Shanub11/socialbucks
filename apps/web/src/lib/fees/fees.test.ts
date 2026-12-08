// apps/web/src/lib/fees/fees.test.ts
//
// Tests for config.ts and fees.ts - pure BigInt fee math.
// These tests can fail (no expect(true) assertions, no mocked DB).

import { describe, it, expect, vi, beforeEach } from 'vitest';
import { FEE_BPS_DENOMINATOR, FEE_RATES_BPS } from './config';
import {
  FeeError,
  assertValidFeeBps,
  computeFeeMinor,
  computeBrandFeeMinor,
  computeCreatorFeeMinor,
} from './fees';

// ---------------------------------------------------------------------------
// config
// ---------------------------------------------------------------------------

describe('fee config', () => {
  it('exposes both rates as BigInt', () => {
    expect(typeof FEE_RATES_BPS.brand).toBe('bigint');
    expect(typeof FEE_RATES_BPS.creator).toBe('bigint');
    expect(typeof FEE_BPS_DENOMINATOR).toBe('bigint');
  });

  it('has rates that pass validation', () => {
    expect(() => assertValidFeeBps(FEE_RATES_BPS.brand)).not.toThrow();
    expect(() => assertValidFeeBps(FEE_RATES_BPS.creator)).not.toThrow();
  });

  it('provisional default is 2% per side', () => {
    expect(FEE_RATES_BPS.brand).toBe(200n);
    expect(FEE_RATES_BPS.creator).toBe(200n);
    expect(FEE_BPS_DENOMINATOR).toBe(10000n);
  });
});

// ---------------------------------------------------------------------------
// computeFeeMinor - exact values
// ---------------------------------------------------------------------------

describe('computeFeeMinor exact values', () => {
  it('returns the fee in minor units', () => {
    expect(computeFeeMinor(10000n, 200n)).toBe(200n);
    expect(computeFeeMinor(100000n, 200n)).toBe(2000n);
    expect(computeFeeMinor(0n, 200n)).toBe(0n);
    expect(computeFeeMinor(12345n, 0n)).toBe(0n);
    expect(computeFeeMinor(12345n, 10000n)).toBe(12345n);
  });
});

// ---------------------------------------------------------------------------
// computeFeeMinor - half-up rounding at 200 bps
// ---------------------------------------------------------------------------

describe('computeFeeMinor rounding', () => {
  it('rounds half-up to the nearest minor unit at 200 bps', () => {
    expect(computeFeeMinor(24n, 200n)).toBe(0n);
    expect(computeFeeMinor(25n, 200n)).toBe(1n);
    expect(computeFeeMinor(74n, 200n)).toBe(1n);
    expect(computeFeeMinor(75n, 200n)).toBe(2n);
  });
});

// ---------------------------------------------------------------------------
// computeFeeMinor - DECIMAL(12,2) maximum
// ---------------------------------------------------------------------------

describe('computeFeeMinor maximum amount', () => {
  it('handles the maximum DECIMAL(12,2) value in minor units', () => {
    // 9,999,999,999.99 in minor units is 999,999,999,999
    expect(computeFeeMinor(999999999999n, 200n)).toBe(20000000000n);
  });
});

// ---------------------------------------------------------------------------
// validation
// ---------------------------------------------------------------------------

describe('fee validation', () => {
  it('throws FeeError for a negative base', () => {
    expect(() => computeFeeMinor(-1n, 200n)).toThrow(FeeError);
  });

  it('throws FeeError for negative basis points', () => {
    expect(() => computeFeeMinor(1000n, -1n)).toThrow(FeeError);
    expect(() => assertValidFeeBps(-1n)).toThrow(FeeError);
  });

  it('throws FeeError for basis points above the denominator', () => {
    expect(() => computeFeeMinor(1000n, 10001n)).toThrow(FeeError);
    expect(() => assertValidFeeBps(10001n)).toThrow(FeeError);
  });

  it('throws FeeError for non-bigint inputs', () => {
    expect(() => computeFeeMinor(100 as unknown as bigint, 200n)).toThrow(FeeError);
    expect(() => computeFeeMinor(10000n, 200 as unknown as bigint)).toThrow(FeeError);
    expect(() => assertValidFeeBps(200 as unknown as bigint)).toThrow(FeeError);
  });
});

// ---------------------------------------------------------------------------
// properties
// ---------------------------------------------------------------------------

describe('computeFeeMinor properties', () => {
  const RATES = [0n, 1n, 50n, 200n, 250n, 1000n, 10000n];

  it('never exceeds the base and never decreases as the base grows', () => {
    for (const bps of RATES) {
      let previous = 0n;
      for (let base = 0n; base <= 2000n; base++) {
        const fee = computeFeeMinor(base, bps);
        expect(fee >= 0n).toBe(true);
        expect(fee <= base).toBe(true);
        expect(fee >= previous).toBe(true);
        previous = fee;
      }
    }
  });
});

// ---------------------------------------------------------------------------
// side wrappers
// ---------------------------------------------------------------------------

describe('side wrappers', () => {
  it('uses the provisional rate for each side', () => {
    expect(computeBrandFeeMinor(10000n)).toBe(200n);
    expect(computeCreatorFeeMinor(10000n)).toBe(200n);
  });

  it('honours an explicit override without affecting the other side', () => {
    expect(computeBrandFeeMinor(10000n, 300n)).toBe(300n);
    expect(computeCreatorFeeMinor(10000n, 50n)).toBe(50n);
    expect(computeBrandFeeMinor(10000n)).toBe(200n);
    expect(computeCreatorFeeMinor(10000n)).toBe(200n);
  });
});

// ---------------------------------------------------------------------------
// side wrappers read the correct config field
//
// Mocked rates differ per side (brand 100 bps, creator 300 bps), so a wrapper
// that read the wrong field would fail. Modules are reset afterwards.
// ---------------------------------------------------------------------------

describe('side wrappers read the correct side', () => {
  beforeEach(() => {
    vi.resetModules();
  });

  it('maps brand to FEE_RATES_BPS.brand and creator to FEE_RATES_BPS.creator', async () => {
    vi.resetModules();
    vi.doMock('./config', () => ({
      FEE_BPS_DENOMINATOR: 10000n,
      FEE_RATES_BPS: { brand: 100n, creator: 300n } as const,
    }));

    const fees = await import('./fees');

    expect(fees.computeBrandFeeMinor(10000n)).toBe(100n);
    expect(fees.computeCreatorFeeMinor(10000n)).toBe(300n);

    vi.doUnmock('./config');
    vi.resetModules();
  });
});
