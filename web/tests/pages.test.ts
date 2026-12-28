import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { Grid, gridKey, pageOf, unmarked } from '../src/lib/grid'
import { Table } from '../src/lib/ui'

type Row = { id: string; name: string }
const list = (n: number): Row[] => Array.from({ length: n }, (_, i) => ({ id: String(i + 1), name: `Item ${i + 1}.` }))
const shown = (html: string) => [...html.matchAll(/Item (\d+)\./g)].map((m) => Number(m[1]))
const from = (a: number, b: number) => Array.from({ length: b - a + 1 }, (_, i) => a + i)

describe('a sheet such as the inventory', () => {
  const sheet = (n: number, at: number, quiet = false) => { const rows = list(n); return renderToStaticMarkup(createElement(Grid<Row>, { label: 'Items', paged: ['item', 'items'], cols: [{ key: 'name', head: 'Description', w: 100, cell: (r: Row) => r.name }], count: n, row: (i: number) => rows[i], at, onAt: () => {}, empty: 'None', quiet })) }
  it('shows the first ten and says how many there are', () => {
    const html = sheet(62, 0)
    expect(shown(html)).toEqual(from(1, 10))
    expect(html).toContain('<b>1 to 10</b> of 62 items')
    expect(html).toContain('>Next</button>')
  })
  it('opens the page the mark is on', () => {
    expect(shown(sheet(62, 10))).toEqual(from(11, 20))
    expect(sheet(62, 10)).toContain('<b>11 to 20</b> of 62 items')
    expect(shown(sheet(62, 61))).toEqual([61, 62])
  })
  it('marks nothing until someone does, on any page', () => {
    for (const page of [0, 2, 6]) {
      const html = sheet(62, unmarked(page))
      expect(shown(html)).toEqual(from(page * 10 + 1, Math.min(62, page * 10 + 10)))
      expect(html).not.toContain('aria-selected="true"')
    }
    expect(sheet(62, 12)).toContain('aria-selected="true"')
    expect([pageOf(unmarked(6), 62), pageOf(unmarked(6), 41), pageOf(unmarked(3), 0), pageOf(25, 62)]).toEqual([6, 4, 0, 2])
  })
  it('tells the box at the top which rows are on the page, and offers all pages under the list', () => {
    const rows = list(25), html = (at: number, n: number) => renderToStaticMarkup(createElement(Grid<Row>, { label: 'Items', paged: ['item', 'items'], cols: [{ key: 'f', head: '', w: 38, sort: false, top: (a, b) => `rows ${a} to ${b}`, cell: () => '' }], count: 25, row: (i) => rows[i], at, onAt: () => {}, empty: '', select: { n, on: () => true, page: () => {}, all: () => {}, none: () => {} } }))
    expect(html(unmarked(), 10)).toContain('rows 0 to 10')
    expect(html(unmarked(2), 10)).toContain('rows 20 to 25')
    expect(html(unmarked(), 10)).toContain('Select all 25')
    expect(html(unmarked(), 25)).not.toContain('Select all')
    expect(html(unmarked(), 0)).not.toContain('Select all')
  })
  it('goes to the first row in sight with the first key', () => {
    for (const key of ['ArrowDown', 'ArrowUp', 'PageDown', 'PageUp']) expect([gridKey(key, unmarked(), 62), gridKey(key, unmarked(2), 62)]).toEqual([0, 20])
    expect(gridKey('ArrowDown', unmarked(), 0)).toBeLessThan(0)
    expect(gridKey('Enter', unmarked(), 62)).toBeNull()
    expect([gridKey('ArrowDown', 0, 62), gridKey('ArrowUp', 0, 62), gridKey('ArrowDown', 61, 62)]).toEqual([1, 0, 61])
  })
  it('gives the second half of a split sheet a page of its own', () => { expect(shown(sheet(62, 35, true))).toEqual(from(1, 10)) })
  it('has no page buttons when everything fits, and none at all when it is empty', () => {
    expect(sheet(10, 0)).toContain('<b>1 to 10</b> of 10 items')
    expect(sheet(10, 0)).not.toContain('>Next</button>')
    expect(sheet(0, 0)).not.toContain('<nav')
  })
})

describe('a table', () => {
  const table = (n: number, more: object = {}) => renderToStaticMarkup(createElement(Table<Row>, { rows: list(n), cols: [{ head: 'Name', cell: (r: Row) => r.name }], rowKey: (r: Row) => r.id, empty: 'None', what: ['person', 'people'], ...more }))
  it('comes in pages of ten', () => {
    expect(shown(table(25))).toEqual(from(1, 10))
    expect(table(25)).toContain('<b>1 to 10</b> of 25 people')
  })
  it('stays as it was when it is short', () => { expect(shown(table(10))).toEqual(from(1, 10)); expect(table(10)).not.toContain('<nav') })
  it('shows a receipt whole', () => { expect(shown(table(25, { all: true }))).toEqual(from(1, 25)); expect(table(25, { all: true })).not.toContain('<nav') })
})
