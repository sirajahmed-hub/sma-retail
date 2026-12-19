// The till's copy of server/Domain/Pricing.cs. Both are run against shared/pricing-cases.json,
// so a receipt printed offline always matches what the server works out later.
// Money is whole paisa, quantity is thousandths, percentages are hundredths of a percent.

export type PriceLine = { variantId: string; categoryId: string; qty: number; unitPrice: number; taxBp: number; discountBp?: number; discountAmount?: number; labelTotal?: number | null }
export type Promo = {
  id: string; name: string; kind: string; scope: string; scopeId?: string | null; percentBp: number; amount: number; buyQty: number; getQty: number
  minSpend: number; coupon?: string | null; fromDate?: string | null; toDate?: string | null; days: number; storeId?: string | null
}
export type PriceInput = {
  lines: PriceLine[]; promos: Promo[]; storeId: string; date: string; pricesIncludeTax: boolean
  coupon?: string | null; cartDiscountBp?: number; cartDiscountAmount?: number
}
export type PricedLine = { gross: number; discount: number; discountName: string; tax: number; total: number }
export type PriceResult = { lines: PricedLine[]; gross: number; discount: number; tax: number; total: number }

/** a × b ÷ c, rounded half away from zero. BigInt, so large carts never lose a paisa. */
export function mulDiv(a: number, b: number, c: number): number {
  let n = BigInt(a) * BigInt(b)
  let d = BigInt(c)
  if (d < 0n) { n = -n; d = -d }
  const half = d / 2n
  return Number(n >= 0n ? (n + half) / d : -((-n + half) / d))
}

export const lineGross = (unitPrice: number, qty: number) => mulDiv(unitPrice, qty, 1000)
/** What is left of a price once the tax inside it is taken out. */
export const withoutTax = (price: number, taxBp: number) => mulDiv(price, 10000, 10000 + taxBp)
export const cashRounding = (amount: number, step: number) => (step <= 1 ? 0 : mulDiv(amount, 1, step) * step - amount)

const weekday = (date: string) => new Date(date + 'T00:00:00Z').getUTCDay()

export function applies(p: Promo, i: Pick<PriceInput, 'storeId' | 'date' | 'coupon'>): boolean {
  return (!p.storeId || p.storeId === i.storeId)
    && (!p.fromDate || p.fromDate <= i.date)
    && (!p.toDate || p.toDate >= i.date)
    && (p.days & (1 << weekday(i.date))) !== 0
    && (!p.coupon || p.coupon.toUpperCase() === (i.coupon ?? '').trim().toUpperCase())
}

const inScope = (p: Promo, l: PriceLine) =>
  p.scope === 'all' || (p.scope === 'category' && p.scopeId === l.categoryId) || (p.scope === 'variant' && p.scopeId === l.variantId)

const clamp = (n: number, lo: number, hi: number) => Math.min(Math.max(n, lo), hi)

export function price(input: PriceInput): PriceResult {
  const { lines } = input
  // A scale label already says what the customer pays. The weight comes from it, not the other way round.
  const gross = lines.map((l) => l.labelTotal ?? lineGross(l.unitPrice, l.qty))
  const disc = lines.map((l, i) => clamp(Math.max(l.discountAmount ?? 0, mulDiv(gross[i], l.discountBp ?? 0, 10000)), 0, gross[i]))
  const name: string[] = disc.map((d) => (d > 0 ? 'Discount' : ''))
  const promos = input.promos.filter((p) => applies(p, input)).sort((a, b) => (a.id.toLowerCase() < b.id.toLowerCase() ? -1 : 1))

  // Line offers do not add up: each line gets whichever single offer is best for the customer.
  for (const p of promos) {
    const offer = lines.map(() => 0)
    if (p.kind === 'percent') lines.forEach((l, i) => { if (inScope(p, l)) offer[i] = mulDiv(gross[i], p.percentBp, 10000) })
    else if (p.kind === 'amount') lines.forEach((l, i) => { if (inScope(p, l)) offer[i] = mulDiv(p.amount, l.qty, 1000) })
    else if (p.kind === 'price') lines.forEach((l, i) => { if (inScope(p, l)) offer[i] = Math.max(0, gross[i] - lineGross(p.amount, l.qty)) }) // a sale price: whatever is above it comes off
    else if (p.kind === 'bxgy' && p.buyQty > 0 && p.getQty > 0) {
      // Dearest units are paid for, the cheapest in each group are free.
      const units: { price: number; line: number }[] = []
      lines.forEach((l, i) => { if (inScope(p, l)) for (let u = 0; u < Math.min(Math.floor(l.qty / 1000), 1000); u++) units.push({ price: l.unitPrice, line: i }) })
      units.sort((a, b) => b.price - a.price || a.line - b.line)
      const group = p.buyQty + p.getQty
      for (let g = 0; g + group <= units.length; g += group) for (let k = g + p.buyQty; k < g + group; k++) offer[units[k].line] += units[k].price
    }
    lines.forEach((_, i) => {
      const capped = Math.min(offer[i], gross[i])
      if (capped > disc[i]) { disc[i] = capped; name[i] = p.name }
    })
  }

  const net = gross.reduce((s, g, i) => s + g - disc[i], 0)
  // One whole-cart discount: the better of the cashier's and any "spend over" offer.
  let cart = clamp(Math.max(input.cartDiscountAmount ?? 0, mulDiv(net, input.cartDiscountBp ?? 0, 10000)), 0, net)
  let cartName = 'Discount'
  for (const p of promos) {
    if (p.kind !== 'spend' || net < p.minSpend) continue
    const off = Math.min(net, Math.max(p.amount, mulDiv(net, p.percentBp, 10000)))
    if (off > cart) { cart = off; cartName = p.name }
  }
  if (cart > 0 && net > 0) {
    // Share it by line value. Leftover paisa go to the largest line.
    let largest = 0
    lines.forEach((_, i) => { if (gross[i] - disc[i] > gross[largest] - disc[largest]) largest = i })
    const share = lines.map((_, i) => Number((BigInt(cart) * BigInt(gross[i] - disc[i])) / BigInt(net)))
    share[largest] += cart - share.reduce((a, b) => a + b, 0)
    share.forEach((s, i) => {
      if (s === 0) return
      disc[i] += s
      name[i] = name[i] === '' || name[i] === cartName ? cartName : `${name[i]} + ${cartName}`
    })
  }

  const priced = lines.map((l, i): PricedLine => {
    const after = gross[i] - disc[i]
    // Rounded once per line, never on the running total.
    const tax = input.pricesIncludeTax ? mulDiv(after, l.taxBp, 10000 + l.taxBp) : mulDiv(after, l.taxBp, 10000)
    return { gross: gross[i], discount: disc[i], discountName: name[i], tax, total: input.pricesIncludeTax ? after : after + tax }
  })
  const sum = (k: 'gross' | 'discount' | 'tax' | 'total') => priced.reduce((s, l) => s + l[k], 0)
  return { lines: priced, gross: sum('gross'), discount: sum('discount'), tax: sum('tax'), total: sum('total') }
}
