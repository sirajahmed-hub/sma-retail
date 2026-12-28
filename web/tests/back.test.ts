import { expect, test } from 'vitest'
import { broughtBack, itemBody, newItem, newSize } from '../src/office/item'

const size = (id: string, active: boolean, p = {}) => ({ ...newSize({ sku: id, label: 'Big', barcode: '111', price: 10000, cost: 8000, reorderPoint: 5000, bin: 'A1', active, ...p }), id })
const line = { name: 'Green tea', label: '', barcode: '', price: 12000, cost: null, reorderPoint: 0, bin: '' }

test('a deleted item comes back with what the list says, and keeps what the list leaves empty', () => {
  const old = { ...newItem(), name: 'Tea', active: false, categoryId: 'c1', picture: 'old', variants: [size('v1', false)] }
  const now = broughtBack(old, 'v1', line, { categoryId: 'c2' })
  expect([now.active, now.name, now.categoryId]).toEqual([true, 'Green tea', 'c2'])
  expect(now.variants[0]).toMatchObject({ active: true, price: 12000, cost: 8000, label: 'Big', barcode: '111', reorderPoint: 5000, bin: 'A1' })
  expect(itemBody(now, old).picture).toBeNull() // no new picture, so the old one stays
})

test('when other sizes are still sold, only the deleted size changes', () => {
  const old = { ...newItem(), name: 'Tea', active: true, categoryId: 'c1', variants: [size('v1', false), size('v2', true)] }
  const now = broughtBack(old, 'v1', line, { categoryId: 'c2' })
  expect([now.name, now.categoryId]).toEqual(['Tea', 'c1'])
  expect(now.variants.map((v) => [v.active, v.price])).toEqual([[true, 12000], [true, 10000]])
})
