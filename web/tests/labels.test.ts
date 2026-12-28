import { expect, test } from 'vitest'
import { forStock, howMany, oneEach, type LabelItem } from '../src/office/labels'

const item = (id: string, stock: number): LabelItem => ({ id, name: id, label: '', sku: id, barcode: null, price: 100, epcs: stock, stock, n: 1 })

test('one label for each product, or as many as are in stock', () => {
  const some = [item('a', 20), item('b', 19), item('c', 0)]
  expect(howMany(some)).toBe('one')
  const all = forStock(some)
  expect([all.map((i) => i.n), howMany(all)]).toEqual([[20, 19, 0], 'stock'])
  expect([oneEach(all).map((i) => i.n), howMany(oneEach(all))]).toEqual([[1, 1, 1], 'one'])
  expect(howMany([{ ...some[0], n: 5 }, some[1]])).toBe('own')
})
