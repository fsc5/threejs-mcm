import { describe, expect, it } from 'vitest';
import { decodeHalfFloat, decodeHalfFloatArray } from '../src/halfFloat';

describe('halfFloat decoder (IEEE 754 binary16)', () => {
  it('decodes exact normal values, zeros, subnormals, infinities, and NaN', () => {
    expect(Object.is(decodeHalfFloat(0x0000), 0)).toBe(true);
    expect(Object.is(decodeHalfFloat(0x8000), -0)).toBe(true);
    expect(decodeHalfFloat(0x3c00)).toBe(1.0);
    expect(decodeHalfFloat(0xbc00)).toBe(-1.0);
    expect(decodeHalfFloat(0x3800)).toBe(0.5);
    expect(decodeHalfFloat(0xc000)).toBe(-2.0);
    expect(decodeHalfFloat(0x7bff)).toBe(65504);
    expect(decodeHalfFloat(0xfbff)).toBe(-65504);

    // Smallest positive normal: 2^-14
    expect(decodeHalfFloat(0x0400)).toBe(Math.pow(2, -14));
    // Smallest positive subnormal: 2^-24
    expect(decodeHalfFloat(0x0001)).toBe(Math.pow(2, -24));
    // Smallest negative subnormal: -2^-24
    expect(decodeHalfFloat(0x8001)).toBe(-Math.pow(2, -24));
    // Largest subnormal: 1023 * 2^-24
    expect(decodeHalfFloat(0x03ff)).toBeCloseTo(1023 * Math.pow(2, -24), 12);

    // Infinities and NaN
    expect(decodeHalfFloat(0x7c00)).toBe(Infinity);
    expect(decodeHalfFloat(0xfc00)).toBe(-Infinity);
    expect(Number.isNaN(decodeHalfFloat(0x7e00))).toBe(true);
    expect(Number.isNaN(decodeHalfFloat(0xffff))).toBe(true);
  });

  it('bulk-decodes Uint16Array identically to scalar decodeHalfFloat', () => {
    const samples = new Uint16Array([0x0000, 0x8000, 0x3c00, 0xbc00, 0x3800, 0x0001, 0x7bff, 0x7c00]);
    const decoded = decodeHalfFloatArray(samples);
    expect(decoded).toBeInstanceOf(Float32Array);
    expect(decoded.length).toBe(samples.length);
    for (let i = 0; i < samples.length; i++) {
      expect(Object.is(decoded[i], decodeHalfFloat(samples[i]!))).toBe(true);
    }
  });
});
