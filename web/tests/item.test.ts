import { expect, test } from 'vitest'
import { marginOf, priceFor } from '../src/office/item'

test('the margin is what is left after the tax and the cost, as in the profit reports', () => {
  expect(marginOf(22000, 18000, 1800)).toBe(345) // 220 is 186.44 without the tax, and 6.44 of that is profit
  expect(marginOf(22000, 18000, 0)).toBe(1818) // no tax in the price
  expect(marginOf(62000, 54500, 1800)).toBe(-373) // dearer than its cost, and still a loss
  expect(marginOf(11800, 0, 1800)).toBe(10000)
})
test('no margin without a price, a cost or a known tax', () => {
  for (const [price, cost, tax] of [[null, 100, 0], [0, 100, 0], [100, null, 0], [100, 50, null]] as const) expect(marginOf(price, cost, tax)).toBeNull()
})
test('a price set by margin is the lowest whole rupee that leaves it', () => {
  expect(priceFor(18000, 1818, 1800)).toBe(26000) // 259.60
  expect(priceFor(10000, 0, 1800)).toBe(11800)
  expect(priceFor(7500, 2500, 0)).toBe(10000)
  for (const tax of [0, 500, 1700, 1800]) for (const margin of [0, 345, 1250, 2500, 9000]) for (const cost of [100, 999, 18000, 54550, 1234567]) {
    const price = priceFor(cost, margin, tax)
    expect(price % 100).toBe(0)
    expect((price * (10000 - margin)) >= cost * (10000 + tax)).toBe(true)
    expect(((price - 100) * (10000 - margin)) < cost * (10000 + tax)).toBe(true)
  }
})
