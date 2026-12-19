import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { cashRounding, mulDiv, price } from '../src/lib/pricing'

const cases = JSON.parse(readFileSync(new URL('../../shared/pricing-cases.json', import.meta.url), 'utf8'))

describe('adding up a cart', () => {
  it.each(cases.map((c: { name: string }) => [c.name, c]))('%s', (_, c: any) => {
    const r = price(c.input)
    expect({ total: r.total, tax: r.tax, discount: r.discount }).toEqual({ total: c.total, tax: c.tax, discount: c.discount })
    if (c.lines) expect(r.lines.map(({ discount, discountName, tax, total }) => ({ discount, discountName, tax, total }))).toEqual(c.lines)
    // Whatever the offers, the lines must add up to the receipt.
    expect(r.lines.reduce((s, l) => s + l.total, 0)).toBe(r.total)
    for (const l of r.lines) { expect(l.discount).toBeGreaterThanOrEqual(0); expect(l.discount).toBeLessThanOrEqual(l.gross) }
  })
  it('rounds cash to whole coins, both ways', () => {
    expect([12349, 12350, 12450, 100].map((a) => cashRounding(a, 100))).toEqual([-49, 50, 50, 0])
    expect(cashRounding(12349, 1)).toBe(0)
  })
  it('does not lose a paisa on very large amounts', () => {
    expect(mulDiv(9_007_199_254_740_991, 1000, 1000)).toBe(9_007_199_254_740_991)
  })
})
