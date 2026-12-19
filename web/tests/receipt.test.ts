import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { expect, test } from 'vitest'
import type { Sold, Store } from '../src/till/engine'
import { Receipt } from '../src/till/Receipt'

const store = (pricesIncludeTax: boolean): Store => ({ id: 's', code: 'LHR', name: 'Lahore', address: '', phone: '', taxNumber: '', timeZone: 'Asia/Karachi', currency: 'Rs', pricesIncludeTax, cashRounding: 100, receiptFooter: '' })
const line = { id: 'l', description: 'Cotton T-shirt, Black, L', qty: 2000, unitPrice: 145000, discount: 29000, discountName: 'Clothing 10% off', taxBp: 1800, tax: 39814, total: 261000 }
const sale = (p: Partial<Sold> = {}): Sold => ({ id: 'x', receiptNo: 'LHR-1-000305', kind: 'sale', soldAt: '2026-12-19T05:48:00Z', cashier: 'Usman Tariq', customer: null, gross: 290000, discount: 29000, tax: 39814, total: 261000, rounding: 0, lines: [line], payments: [{ method: 'cash', amount: 261000 }], ...p }) as Sold
const rows = (s: Sold, included = true) => [...renderToStaticMarkup(createElement(Receipt, { sale: s, store: store(included), business: 'Demo Mart' })).matchAll(/<div class="r[^"]*"><span>(.*?)<\/span><span>(.*?)<\/span><\/div>/g)].map((m) => [m[1].replace('&nbsp;', '').trim(), m[2]])

test('subtotal, then tax, then total, then how it was paid', () => {
  expect(rows(sale()).slice(3)).toEqual([['Subtotal before tax', '2,211.86'], ['Tax 18%', '398.14'], ['Total', 'Rs 2,610'], ['Cash', '2,610'], ['You saved', '290']])
})

test('prices without tax: the lines add up to the subtotal', () => {
  const s = sale({ discount: 0, tax: 1800, total: 11800, lines: [{ ...line, qty: 1000, unitPrice: 10000, discount: 0, tax: 1800, total: 11800 }], payments: [{ method: 'cash', amount: 11800 }] as Sold['payments'] })
  expect(rows(s, false).slice(1)).toEqual([['1 × 100', '100'], ['Subtotal', '100'], ['Tax 18%', '18'], ['Total', 'Rs 118'], ['Cash', '118']])
})

test('each tax rate has its own line, and rounding comes before the total', () => {
  const s = sale({ discount: 0, tax: 3300, total: 23300, rounding: -50, lines: [{ ...line, discount: 0, tax: 1800, total: 11800 }, { ...line, id: 'm', discount: 0, taxBp: 1500, tax: 1500, total: 11500 }], payments: [{ method: 'cash', amount: 23250 }] as Sold['payments'] })
  expect(rows(s).slice(3)).toEqual([['Subtotal before tax', '200'], ['Tax 15%', '15'], ['Tax 18%', '18'], ['Rounding', '−0.50'], ['Total', 'Rs 232.50'], ['Cash', '232.50']])
})

test('nothing taxable: no subtotal and no tax, only the total', () => {
  const s = sale({ discount: 0, tax: 0, total: 38000, lines: [{ ...line, qty: 1000, unitPrice: 38000, discount: 0, taxBp: 0, tax: 0, total: 38000 }], payments: [{ method: 'cash', amount: 38000 }] as Sold['payments'] })
  expect(rows(s).slice(2)).toEqual([['Total', 'Rs 380'], ['Cash', '380']])
})
