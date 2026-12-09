/**
 * Round to whole cents, half away from zero, as people expect: 1.005 → 1.01.
 *
 * `Math.round(n * 100) / 100` gets this wrong because 1.005 is stored as
 * 1.00499999…, so it gives 1.00. Shifting the decimal point in the number's
 * text ("1.005e2" is exactly 100.5) avoids the binary error.
 *
 * Shared by the client and the server (imported at runtime): no dependencies.
 */
export function roundCents(n: number): number {
  if (!Number.isFinite(n)) return n
  const s = String(Math.abs(n))
  // Tiny or huge numbers print with an exponent already; plain maths is exact enough there
  const cents = s.includes('e') ? Math.round(Math.abs(n) * 100) : Math.round(Number(`${s}e2`))
  const rounded = cents / 100
  return n < 0 ? -rounded : rounded
}
