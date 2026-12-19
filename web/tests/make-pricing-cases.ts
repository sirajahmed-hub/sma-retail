// Writes shared/pricing-cases.json, which the C# and the TypeScript tests both run.
//   node tests/make-pricing-cases.ts
// The first group was worked out by hand. The second is 600 random carts: their answers come from the
// TypeScript copy, so the C# test fails if the two ever disagree by a single paisa.

import { writeFileSync } from 'node:fs'
import { price, type PriceInput, type PriceLine, type Promo } from '../src/lib/pricing.ts'

type Case = { name: string; input: PriceInput; total: number; tax: number; discount: number; lines?: { discount: number; discountName: string; tax: number; total: number }[] }

const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`
const store = id(1), otherStore = id(2), food = id(10), clothes = id(11)
const friday = '2026-12-18'
const line = (variant: number, categoryId: string, unitPrice: number, qty = 1000, taxBp = 0, more: Partial<PriceLine> = {}): PriceLine => ({ variantId: id(variant), categoryId, unitPrice, qty, taxBp, discountBp: 0, discountAmount: 0, ...more })
const promo = (n: number, p: Partial<Promo>): Promo => ({ id: id(n), name: 'Offer ' + n, kind: 'percent', scope: 'all', scopeId: null, percentBp: 0, amount: 0, buyQty: 0, getQty: 0, minSpend: 0, coupon: null, fromDate: null, toDate: null, days: 127, storeId: null, ...p })
const cart = (lines: PriceLine[], promos: Promo[] = [], more: Partial<PriceInput> = {}): PriceInput => ({ lines, promos, storeId: store, date: friday, pricesIncludeTax: true, coupon: null, cartDiscountBp: 0, cartDiscountAmount: 0, ...more })

const byHand: Case[] = [
  { name: '18% tax inside the price', input: cart([line(1, food, 11800, 1000, 1800)]), total: 11800, tax: 1800, discount: 0 },
  { name: '18% tax added on top', input: cart([line(1, food, 10000, 1000, 1800)], [], { pricesIncludeTax: false }), total: 11800, tax: 1800, discount: 0 },
  { name: '375 g at Rs 3,200 a kilo', input: cart([line(1, food, 320000, 375)]), total: 120000, tax: 0, discount: 0 },
  { name: 'a scale label is charged as printed', input: cart([line(1, food, 43210, 203, 1800, { labelTotal: 8765 })]), total: 8765, tax: 1337, discount: 0 },
  { name: '10% off a scale label', input: cart([line(1, food, 43210, 203, 0, { labelTotal: 8765 })], [promo(50, { percentBp: 1000 })]), total: 7888, tax: 0, discount: 877 },
  { name: 'half a paisa rounds up', input: cart([line(1, food, 333, 1500)]), total: 500, tax: 0, discount: 0 },
  { name: 'tax is rounded on each line, not on the sum', input: cart([line(1, food, 33, 1000, 1000), line(2, food, 33, 1000, 1000), line(3, food, 33, 1000, 1000)], [], { pricesIncludeTax: false }), total: 108, tax: 9, discount: 0 },
  { name: '10% off clothing only', input: cart([line(1, clothes, 145000, 1000, 1800), line(2, food, 10000)], [promo(50, { percentBp: 1000, scope: 'category', scopeId: clothes })]), total: 140500, tax: 19907, discount: 14500,
    lines: [{ discount: 14500, discountName: 'Offer 50', tax: 19907, total: 130500 }, { discount: 0, discountName: '', tax: 0, total: 10000 }] },
  { name: 'buy 3 get 1: the cheapest is free', input: cart([line(1, food, 10000, 2000), line(2, food, 8000, 2000)], [promo(50, { kind: 'bxgy', buyQty: 3, getQty: 1 })]), total: 28000, tax: 0, discount: 8000,
    lines: [{ discount: 0, discountName: '', tax: 0, total: 20000 }, { discount: 8000, discountName: 'Offer 50', tax: 0, total: 8000 }] },
  { name: 'buy 3 get 1 with only 3', input: cart([line(1, food, 10000, 3000)], [promo(50, { kind: 'bxgy', buyQty: 3, getQty: 1 })]), total: 30000, tax: 0, discount: 0 },
  { name: 'Rs 200 off over Rs 3,000, shared so it adds up', input: cart([line(1, food, 200000), line(2, food, 100000)], [promo(50, { kind: 'spend', amount: 20000, minSpend: 300000 })]), total: 280000, tax: 0, discount: 20000,
    lines: [{ discount: 13334, discountName: 'Offer 50', tax: 0, total: 186666 }, { discount: 6666, discountName: 'Offer 50', tax: 0, total: 93334 }] },
  { name: 'one paisa short of the offer', input: cart([line(1, food, 299999)], [promo(50, { kind: 'spend', amount: 20000, minSpend: 300000 })]), total: 299999, tax: 0, discount: 0 },
  { name: 'the better of two offers, never both', input: cart([line(1, food, 100000)], [promo(50, { percentBp: 1000 }), promo(51, { kind: 'amount', amount: 15000 })]), total: 85000, tax: 0, discount: 15000 },
  { name: 'cashier discount smaller than the offer', input: cart([line(1, food, 100000, 1000, 0, { discountBp: 500 })], [promo(50, { percentBp: 1000 })]), total: 90000, tax: 0, discount: 10000 },
  { name: 'a discount never goes below zero', input: cart([line(1, food, 5000, 1000, 1800, { discountAmount: 9000 })]), total: 0, tax: 0, discount: 5000 },
  { name: 'coupon not given', input: cart([line(1, food, 100000)], [promo(50, { percentBp: 1000, coupon: 'SAVE10' })]), total: 100000, tax: 0, discount: 0 },
  { name: 'coupon in small letters with a space', input: cart([line(1, food, 100000)], [promo(50, { percentBp: 1000, coupon: 'SAVE10' })], { coupon: ' save10 ' }), total: 90000, tax: 0, discount: 10000 },
  { name: 'offer ended yesterday', input: cart([line(1, food, 100000)], [promo(50, { percentBp: 1000, toDate: '2026-12-17' })]), total: 100000, tax: 0, discount: 0 },
  { name: 'offer on its last day', input: cart([line(1, food, 100000)], [promo(50, { percentBp: 1000, toDate: friday })]), total: 90000, tax: 0, discount: 10000 },
  { name: 'weekend offer on a Friday', input: cart([line(1, food, 100000)], [promo(50, { percentBp: 1000, days: 1 | 64 })]), total: 100000, tax: 0, discount: 0 },
  { name: 'Friday offer on a Friday', input: cart([line(1, food, 100000)], [promo(50, { percentBp: 1000, days: 32 })]), total: 90000, tax: 0, discount: 10000 },
  { name: "another store's offer", input: cart([line(1, food, 100000)], [promo(50, { percentBp: 1000, storeId: otherStore })]), total: 100000, tax: 0, discount: 0 },
  { name: 'a sale price', input: cart([line(1, food, 100000, 2000)], [promo(50, { kind: 'price', amount: 80000, scope: 'variant', scopeId: id(1) })]), total: 160000, tax: 0, discount: 40000 },
  { name: 'a sale price above the usual price changes nothing', input: cart([line(1, food, 100000)], [promo(50, { kind: 'price', amount: 120000 })]), total: 100000, tax: 0, discount: 0 },
  { name: 'a better offer wins over the sale price', input: cart([line(1, food, 100000)], [promo(50, { kind: 'price', amount: 95000 }), promo(51, { percentBp: 1000 })]), total: 90000, tax: 0, discount: 10000 },
  { name: 'line offer, then a whole-cart discount', input: cart([line(1, food, 100000)], [promo(50, { percentBp: 1000 })], { cartDiscountBp: 1000 }), total: 81000, tax: 0, discount: 19000,
    lines: [{ discount: 19000, discountName: 'Offer 50 + Discount', tax: 0, total: 81000 }] },
]

let seed = 20261218
const rnd = () => { seed = (seed + 0x6d2b79f5) | 0; let t = Math.imul(seed ^ (seed >>> 15), 1 | seed); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296 }
const int = (lo: number, hi: number) => lo + Math.floor(rnd() * (hi - lo + 1))
const pick = <T,>(a: readonly T[]): T => a[int(0, a.length - 1)]

const random = Array.from({ length: 600 }, (_, n): Case => {
  const lines = Array.from({ length: int(1, 9) }, () => line(int(100, 112), pick([food, clothes]), pick([int(1, 999), int(1000, 99999), int(100000, 5_000_000)]), rnd() < 0.3 ? int(1, 9999) : int(1, 12) * 1000, pick([0, 500, 1250, 1700, 1800]),
    rnd() < 0.15 ? { discountBp: int(1, 10000) } : rnd() < 0.1 ? { discountAmount: int(1, 300000) } : {}))
  const promos = Array.from({ length: int(0, 5) }, (_, i) => promo(200 + int(0, 99) * 10 + i, {
    kind: pick(['percent', 'amount', 'bxgy', 'spend', 'price']), ...pick([{ scope: 'all' }, { scope: 'category', scopeId: food }, { scope: 'category', scopeId: clothes }, { scope: 'variant', scopeId: id(int(100, 112)) }]),
    percentBp: int(0, 6000), amount: int(0, 40000), buyQty: int(1, 4), getQty: int(1, 2), minSpend: pick([0, 50000, 1_000_000]), coupon: rnd() < 0.2 ? 'EID' : null,
    fromDate: rnd() < 0.2 ? pick(['2026-12-10', '2026-12-18', '2026-12-19']) : null, toDate: rnd() < 0.2 ? pick(['2026-12-17', '2026-12-18', '2026-12-30']) : null, days: rnd() < 0.2 ? int(0, 127) : 127, storeId: rnd() < 0.1 ? pick([store, otherStore]) : null,
  }))
  const input = cart(lines, promos, { pricesIncludeTax: rnd() < 0.6, coupon: rnd() < 0.3 ? pick(['eid', 'EID ', 'NOPE']) : null, cartDiscountBp: rnd() < 0.15 ? int(1, 10000) : 0, cartDiscountAmount: rnd() < 0.1 ? int(1, 500000) : 0, date: pick([friday, '2026-12-19', '2027-02-28']) })
  const r = price(input)
  return { name: `random ${n + 1}`, input, total: r.total, tax: r.tax, discount: r.discount, lines: r.lines.map(({ discount, discountName, tax, total }) => ({ discount, discountName, tax, total })) }
})

writeFileSync(new URL('../../shared/pricing-cases.json', import.meta.url), '[\n' + [...byHand, ...random].map((c) => JSON.stringify(c)).join(',\n') + '\n]\n')
console.log(`${byHand.length} worked out by hand, ${random.length} random`)
