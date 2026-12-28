import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { expect, test } from 'vitest'
import type { Sold, Store } from '../src/till/engine'
import { barWidth } from '../src/lib/barcode'
import { isReceiptNo } from '../src/lib/codes'
import { pdfFile } from '../src/lib/pdf'
import { Receipt } from '../src/till/Receipt'

const store = (pricesIncludeTax: boolean): Store => ({ id: 's', code: 'LHR', name: 'Lahore', address: '', phone: '', taxNumber: '', timeZone: 'Asia/Karachi', currency: 'Rs', pricesIncludeTax, cashRounding: 100, receiptFooter: '' })
const line = { id: 'l', description: 'Cotton T-shirt, Black, L', qty: 2000, unitPrice: 145000, discount: 29000, discountName: 'Clothing 10% off', taxBp: 1800, tax: 39814, total: 261000 }
const sale = (p: Partial<Sold> = {}): Sold => ({ id: 'x', receiptNo: 'LHR-1-000305', kind: 'sale', soldAt: '2026-12-19T05:48:00Z', cashier: 'Usman Tariq', customer: null, gross: 290000, discount: 29000, tax: 39814, total: 261000, rounding: 0, lines: [line], payments: [{ method: 'cash', amount: 261000 }], ...p }) as Sold
const rows = (s: Sold, included = true) => [...renderToStaticMarkup(createElement(Receipt, { sale: s, store: store(included), business: 'Demo Mart' })).matchAll(/<div class="r[^"]*"><span>([^<]*)<\/span><span>([^<]*)<\/span><\/div>/g)].map((m) => [m[1].replace('&nbsp;', '').trim(), m[2]])

test('subtotal, then tax, then total, then how it was paid', () => {
  expect(rows(sale()).slice(3)).toEqual([['Subtotal before tax', '2,211.86'], ['Tax 18%', '398.14'], ['Total', 'Rs 2,610'], ['Cash', '2,610'], ['You saved', '290']])
})

test('prices without tax: the lines add up to the subtotal', () => {
  const s = sale({ discount: 0, tax: 1800, total: 11800, lines: [{ ...line, qty: 1000, unitPrice: 10000, discount: 0, tax: 1800, total: 11800 }], payments: [{ method: 'cash', amount: 11800 }] as Sold['payments'] })
  expect(rows(s, false)).toEqual([['1 × 100', '100'], ['1 item', '1 piece'], ['Subtotal', '100'], ['Tax 18%', '18'], ['Total', 'Rs 118'], ['Cash', '118']])
})

test('each tax rate has its own line, and rounding comes before the total', () => {
  const s = sale({ discount: 0, tax: 3300, total: 23300, rounding: -50, lines: [{ ...line, discount: 0, tax: 1800, total: 11800 }, { ...line, id: 'm', discount: 0, taxBp: 1500, tax: 1500, total: 11500 }], payments: [{ method: 'cash', amount: 23250 }] as Sold['payments'] })
  expect(rows(s).slice(3)).toEqual([['Subtotal before tax', '200'], ['Tax 15%', '15'], ['Tax 18%', '18'], ['Rounding', '−0.50'], ['Total', 'Rs 232.50'], ['Cash', '232.50']])
})

const text = (s: Sold, copy = false) => renderToStaticMarkup(createElement(Receipt, { sale: s, store: store(true), business: 'Demo Mart', copy })).replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ')

test('a receipt says what it is, from which till, and ends with its number as a barcode', () => {
  const html = renderToStaticMarkup(createElement(Receipt, { sale: sale({ till: 'LHR till 1' }), store: store(true), business: 'Demo Mart' }))
  expect(html).toContain('aria-label="Barcode LHR-1-000305"')
  expect(html).toContain('width="70.125mm"') // 187 bars of 3 printer dots
  expect(text(sale({ till: 'LHR till 1' }))).toMatch(/Sales receipt Receipt no\. LHR-1-000305 Date 19 Dec 2026, 10:48 Till LHR till 1 Cashier Usman Tariq .* LHR-1-000305 $/)
  expect(text(sale(), true)).toContain('Sales receipt (copy)')
  expect(text(sale({ kind: 'return' }))).toMatch(/ Return Receipt no/)
  expect(text(sale({ voided: true }), true)).toMatch(/ VOID Receipt no/)
})

test('pieces are counted, and what is weighed is one piece', () => {
  const s = sale({ lines: [{ ...line, qty: 3000 }, { ...line, id: 'm', qty: 1250 }] })
  expect(rows(s)).toContainEqual(['2 items', '4 pieces'])
})

test('a bar is 3 printer dots wide, or 2 when the number is long', () => {
  expect(barWidth(187, 72)).toBe(70.125)
  expect(barWidth(198, 72)).toBe(49.5)
  expect(barWidth(400, 72)).toBe(72)
})

test('the number on a receipt is told from the codes of items', () => {
  for (const n of ['LHR-1-000312', ' lhr-12-1000000 ', '*ISB-3-000001*']) expect(isReceiptNo(n)).toBe(true)
  for (const n of ['HIL-WISPY-01', '8961008208039', 'LHR-1-312', 'LHR-000312', '']) expect(isReceiptNo(n)).toBe(false)
})

test('the PDF is one page as wide as the paper roll, and every part is where its table says', async () => {
  const file = await pdfFile(1280, 1600, new Uint8Array(1280 * 1600).fill(255)), bytes = Buffer.from(await file.arrayBuffer()), t = bytes.toString('latin1')
  expect(file.type).toBe('application/pdf')
  expect(t).toContain('/MediaBox [0 0 226.77 283.46]') // 80 by 100 mm
  const table = Number(/startxref\n(\d+)/.exec(t)![1])
  expect(t.slice(table, table + 4)).toBe('xref')
  const at = [...t.slice(table).matchAll(/^(\d{10}) 00000 n /gm)].map((m) => Number(m[1]))
  expect(at.map((n) => t.slice(n, n + 7))).toEqual([1, 2, 3, 4, 5].map((n) => `${n} 0 obj`))
  expect(bytes.length).toBeLessThan(5000)
})

test('nothing taxable: no subtotal and no tax, only the total', () => {
  const s = sale({ discount: 0, tax: 0, total: 38000, lines: [{ ...line, qty: 1000, unitPrice: 38000, discount: 0, taxBp: 0, tax: 0, total: 38000 }], payments: [{ method: 'cash', amount: 38000 }] as Sold['payments'] })
  expect(rows(s).slice(2)).toEqual([['Total', 'Rs 380'], ['Cash', '380']])
})
