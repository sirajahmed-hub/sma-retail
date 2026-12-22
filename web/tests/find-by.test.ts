import { describe, expect, it } from 'vitest'
import { colsBy, type Col } from '../src/lib/ui'
import { frontOf, orderFor } from '../src/office/window'

describe('Find by', () => {
  const cell = () => ''
  const cols: Col<unknown>[] = [{ head: 'SKU', by: 'sku', cell }, { head: 'Supplier', by: 'supplier', only: true, cell }, { head: 'Description', by: 'name', cell }, { head: 'Price', cell }]
  const heads = (by: Parameters<typeof colsBy>[1]) => colsBy(cols, by).map((c) => c.head + (c.tint ? '*' : ''))
  it('brings what is searched in to the front', () => {
    expect(heads('')).toEqual(['SKU', 'Description', 'Price'])
    expect(heads('sku')).toEqual(['SKU*', 'Description', 'Price'])
    expect(heads('name')).toEqual(['Description*', 'SKU', 'Price'])
    expect(heads('supplier')).toEqual(['Supplier*', 'SKU', 'Description', 'Price'])
    expect(heads('epc')).toEqual(['SKU', 'Description', 'Price']) // a list without that column
  })
  it('sorts the big lists by it, and goes back to their own order', () => {
    const sheet = { cols: [{ key: 'name' }, { key: 'code' }, { key: 'last' }, { key: 'first' }, { key: 'note', sort: false }], sort: 'date', desc: true, front: { sku: ['code'], name: ['first', 'last'] } }
    expect(frontOf(sheet, 'sku')).toEqual(['code'])
    expect(frontOf(sheet, 'name')).toEqual(['first', 'last'])
    expect(frontOf(sheet, '')).toEqual([])
    expect(orderFor(sheet, 'sku')).toEqual({ sort: 'code', desc: false })
    expect(orderFor(sheet, 'name')).toEqual({ sort: 'first', desc: false })
    expect(orderFor(sheet, 'note')).toEqual({ sort: 'date', desc: true })
    expect(orderFor(sheet, '')).toEqual({ sort: 'date', desc: true })
  })
})
