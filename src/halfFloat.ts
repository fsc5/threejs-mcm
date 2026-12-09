const scratchFloat = new Float32Array(1);
const scratchUint32 = new Uint32Array(scratchFloat.buffer);

let halfToFloatTable: Float32Array | null = null;

/**
 * Decode a single IEEE 754 binary16 (half-precision float) bit pattern into a JS number.
 * Handles normalized values, subnormals, signed zero, +/-Infinity, and NaN.
 */
export function decodeHalfFloat(bits: number): number {
  const b = bits & 0xffff;
  const sign = (b & 0x8000) << 16;
  const exp = (b >>> 10) & 0x1f;
  const frac = b & 0x03ff;

  if (exp === 0) {
    if (frac === 0) {
      scratchUint32[0] = sign;
      return scratchFloat[0]!;
    }
    // Subnormal: (-1)^sign * frac * 2^-24
    const val = frac * 5.960464477539063e-8;
    return sign !== 0 ? -val : val;
  }

  if (exp === 0x1f) {
    // +/-Infinity or NaN
    scratchUint32[0] = sign | 0x7f800000 | (frac << 13);
    return scratchFloat[0]!;
  }

  // Normalized: float32 bias (127) - float16 bias (15) = 112
  scratchUint32[0] = sign | ((exp + 112) << 23) | (frac << 13);
  return scratchFloat[0]!;
}

function getHalfToFloatTable(): Float32Array {
  if (halfToFloatTable === null) {
    const table = new Float32Array(65536);
    for (let i = 0; i < 65536; i++) {
      table[i] = decodeHalfFloat(i);
    }
    halfToFloatTable = table;
  }
  return halfToFloatTable;
}

/**
 * Decode an array of IEEE 754 binary16 values (stored as Uint16Array) into a Float32Array.
 * Uses a lazily initialized 65536-entry lookup table for fast bulk conversion.
 */
export function decodeHalfFloatArray(src: Uint16Array): Float32Array {
  const table = getHalfToFloatTable();
  const out = new Float32Array(src.length);
  for (let i = 0; i < src.length; i++) {
    out[i] = table[src[i]!]!;
  }
  return out;
}
