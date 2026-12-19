import { readFileSync, readdirSync } from 'node:fs'
import { expect, test } from 'vitest'
import { scaleLabel } from '../src/lib/codes'
import { groupSizes, parseCsv, pictureFor, readList } from '../src/lib/csv'

const list = (...lines: string[]) => readList(['SKU,Barcode,Description,Size,Price,Stock', ...lines].join('\r\n'))

test('a file from Excel is split into cells, whatever Excel puts between them', () => {
  expect(parseCsv('\ufeffa,b\r\n"1,5","say ""hi"""\r\n\r\n')).toEqual([['a', 'b'], ['1,5', 'say "hi"']])
  expect(parseCsv('a;b\n1,5;2')).toEqual([['a', 'b'], ['1,5', '2']])
  expect(parseCsv('a\tb\n"two\nlines"\t2')).toEqual([['a', 'b'], ['two\nlines', '2']])
})

test('columns are found by name, in any order and by their other names', () => {
  const [r] = readList('Qty in Stock,Sale price,NAME,Stock Code,Dept\n20,"1,250.50",Green tea,tea-1,Grocery')
  expect(r).toMatchObject({ name: 'Green tea', sku: 'TEA-1', dept: 'Grocery', price: 125050, stock: 20000, cost: null, unit: 'pc', problem: '', line: 2 })
})

test('a line that cannot be used says why', () => {
  const rows = list('A1,111,Tea,,100,5', 'A1,222,Coffee,,100,5', 'A3,111,Cocoa,,100,5', 'A4,,,,100,5', 'A5,,Milk,,abc,5', 'A6,,Milk,,100,-2', 'A7,2.9E+12,Milk,,100,1')
  expect(rows.map((r) => r.problem)).toEqual(['', 'SKU A1 is already on line 2.', 'Barcode 111 is already on line 2.', 'It has no description.', 'The price is not a number.', 'The stock is not a number.', expect.stringContaining('Excel cut this barcode short')])
})

test('a file that is no list of items is refused', () => {
  expect(() => readList('hello')).toThrow('first line')
  expect(() => readList('Description,Price')).toThrow('no items')
})

test('sizes of one item are entered together, and the same size twice is not', () => {
  const sets = groupSizes(list('T1,,T-shirt,S,900,1', 'T2,,T-shirt,M,900,1', 'T3,,Mug,,300,1', 'T4,,Mug,,300,1', 'T5,,T-shirt,M,950,1'))
  expect(sets.map((g) => g.map((r) => r.sku).join(' '))).toEqual(['T1 T2', 'T3', 'T4', 'T5'])
})

test('a picture is found by the name in the list, or by the SKU or the barcode', () => {
  const [a, b, c, d] = readList('SKU,Barcode,Description,Price,Picture\nA1,111,Tea,1,C:\\photos\\Tea.JPG\nB2,222,Cocoa,1,\nC3,333,Milk,1,\nD4,444,Salt,1,none.jpg')
  const files = ['tea.jpg', 'b2.png', '333.jpeg', 'other.jpg']
  expect([a, b, c, d].map((r) => pictureFor(r, files))).toEqual(['tea.jpg', 'b2.png', '333.jpeg', undefined])
})

test('the sample list has 30 good items, 20 of each, a picture for all, SKUs of letters and numbers, and barcodes that scan', () => {
  const at = new URL('../../sample-items/', import.meta.url)
  const rows = readList(readFileSync(new URL('30-items.csv', at), 'utf8')), files = readdirSync(new URL('pictures', at))
  expect(rows).toHaveLength(30)
  expect(groupSizes(rows)).toHaveLength(30)
  for (const r of rows) {
    expect(r.problem).toBe('')
    expect(r.stock).toBe(20000)
    expect(r.sku).toMatch(/^(?=.*[A-Z])(?=.*\d)[A-Z0-9-]+$/)
    expect(files).toContain(pictureFor(r, files))
    expect([...r.barcode.padStart(13, '0')].reduce((s, d, i) => s + Number(d) * (i % 2 ? 3 : 1), 0) % 10).toBe(0)
    expect(scaleLabel(r.barcode)).toBeNull()
  }
})
