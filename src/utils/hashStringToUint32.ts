/**
 * FNV-1a 32-bit hash for deterministic seeds from string ids.
 * Stable across runs (not crypto-strong).
 */
export function hashStringToUint32(input: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < input.length; i += 1) {
    h ^= input.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return h >>> 0;
}
