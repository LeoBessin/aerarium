import { expect, it } from 'vitest'
import { roundCents } from './money'

it.each([
  [1.005, 1.01], // Math.round(1.005 * 100) / 100 gives 1.00
  [1.255, 1.26],
  [8.345, 8.35],
  [1234567.895, 1234567.9],
  [3.456, 3.46],
  [3.454, 3.45],
  [12.5, 12.5],
  [0.1 + 0.2, 0.3],
  [-1.005, -1.01],
  [1e-7, 0],
  [0, 0],
])('%d → %d', (input, expected) => {
  expect(roundCents(input)).toBe(expected)
})

it('sums of rounded amounts stay in cents', () => {
  const total = [0.1, 0.2, 0.3].reduce((s, n) => roundCents(s + n), 0)
  expect(total).toBe(0.6)
})
