import { readFileSync, readdirSync } from 'node:fs'
import { expect, test } from 'vitest'
import { scaleLabel } from '../src/lib/codes'
import { addedMeanwhile, alreadyIn, groupSizes, HEADS, inStockAlready, parseCsv, pictureFor, placeOf, readList, type Known } from '../src/lib/csv'
import { dupeLines, takeTags, typedTwice } from '../src/lib/pieces'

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

const E = (n: number) => 'E2801170' + String(n).padStart(16, '0')
const tagged = (...lines: string[]) => readList(['SKU,Barcode,EPC,Description,Size,Unit,Price,Stock', ...lines].join('\r\n'))

test('the example file has a column for the EPC, beside the other two codes', () => {
  expect(HEADS.slice(0, 3)).toEqual(['SKU', 'Barcode', 'EPC'])
})

test('one cell holds the EPC of every piece, however they are separated', () => {
  const rows = tagged(`A1,,${E(1)} ${E(2)},Tea,,pc,100,2`, `A2,,"${E(3)}, ${E(4)};${E(5)}",Milk,,pc,100,3`, `A3,,"${E(6)}\n${E(7)}",Salt,,pc,100,`, 'A4,,E280 1170 0000 0000 0000 0008,Mug,,pc,100,1', 'A5,,,Jam,,pc,100,20')
  expect(rows.map((r) => [r.problem, r.epcs.length, r.stock])).toEqual([['', 2, 2000], ['', 3, 3000], ['', 2, 2000], ['', 1, 1000], ['', 0, 20000]])
  expect(rows[3].epcs).toEqual([E(8)])
})

test('an item can also have one line for each piece', () => {
  const each = tagged(`A1,,${E(1)},Tea,,pc,100,1`, `A1,,${E(2)},Tea,,pc,100,1`, `A1,,${E(3)},,,,,1`, 'B2,,,Mug,,pc,300,5')
  expect(each.map((r) => [r.sku, r.line, r.epcs, r.stock, r.problem])).toEqual([['A1', 2, [E(1), E(2), E(3)], 3000, ''], ['B2', 5, [], 5000, '']])
  // The same number on every line, or only on the first, is the stock of the item.
  expect(tagged(`A1,,${E(1)},Tea,,pc,100,20`, `A1,,${E(2)},Tea,,pc,100,20`)[0]).toMatchObject({ stock: 20000, problem: '' })
  expect(tagged(`A1,,${E(1)},Tea,,pc,100,2`, `A1,,${E(2)},Tea,,pc,100,`)[0]).toMatchObject({ stock: 2000, problem: '' })
  expect(tagged(`A1,,${E(1)},Tea,,pc,100,`, `A1,,${E(2)},Tea,,pc,100,`)[0]).toMatchObject({ stock: 2000, problem: '' })
  expect(tagged(`A1,,${E(1)},Tea,,pc,100,20`, `A1,,${E(2)},Tea,,pc,100,30`)[0].problem).toBe('Line 3 says 30 in stock, and line 2 says 20.')
  // Without an EPC it is a mistake, as before.
  expect(tagged('A1,,,Tea,,pc,100,1', 'A1,,,Tea,,pc,100,1')[1].problem).toBe('SKU A1 is already on line 2.')
  expect(tagged(`A1,,${E(1)},Tea,,pc,100,1`, `A1,,${E(2)},Coffee,,pc,100,1`)[1].problem).toBe('SKU A1 is already on line 2.')
})

test('an EPC that is wrong, cut short, or one too many is said', () => {
  const rows = tagged('A1,,12345,Tea,,pc,100,1', 'A2,,3.034E+23,Milk,,pc,100,1', `A3,,${E(1)} ${E(2)},Salt,,pc,100,1`)
  expect(rows.map((r) => r.problem)).toEqual([expect.stringContaining('“12345” is not an EPC'), expect.stringContaining('Excel cut this EPC short'), 'It has 2 EPCs, but 1 in stock.'])
})

test('the same EPC twice in a file stays with the first piece, and the other has to be read', () => {
  const [a, b] = tagged(`A1,,${E(1)} ${E(2)},Tea,,pc,100,2`, `B2,,${E(2)} ${E(3)} ${E(3)},Mug,Big,pc,300,3`)
  expect([a.epcs, a.dupes, b.epcs]).toEqual([[E(1), E(2)], [], [E(3)]])
  expect(dupeLines(b.dupes)).toEqual([`Duplicate EPC: ${E(2)} belongs to Tea (A1), line 2 of this file already.`, `Duplicate EPC: ${E(3)} belongs to another piece of this item already.`])
})

test('goods sold by weight have no pieces to put a tag on', () => {
  expect(tagged('A1,,,Sugar,,kg,150,50', 'A2,,,Cloth,,pc,150,2.5', 'A3,,,Rice bag,5 kg,pc,900,5').map((r) => r.loose)).toEqual([true, true, false])
})

test('tags that are read go to the item, and one that something else has is reported once', () => {
  const taken = new Map([[E(9), 'Ariel (ARL-1)'], [E(8), 'Ariel (ARL-1)']])
  let g = takeTags([], [], [E(1), E(9), E(1)], taken)
  g = takeTags(g.epcs, g.dupes, [E(2), E(9), E(8), E(1)], taken)
  expect(g.epcs).toEqual([E(1), E(2)])
  expect(dupeLines(g.dupes)).toEqual([`2 duplicate EPCs belong to Ariel (ARL-1) already: ${E(9)}, ${E(8)}.`])
  expect([...typedTwice([{ epc: E(1), serial: '' }, { epc: E(2), serial: '' }, { epc: E(1).toLowerCase(), serial: '' }, { epc: '', serial: '' }, { epc: '', serial: '' }])]).toEqual([E(1)])
})

test('a line of an item that is there already adds to its stock, or says why not', () => {
  const known = (p: Partial<Known>): Known => ({ id: 'k1', productId: 'p1', photo: null, name: 'Tea', label: '', sku: 'A1', barcode: '111', kind: 'standard', soldByWeight: false, trackExpiry: false, serialized: false, stores: [], active: true, onHand: 0, ...p })
  const [r, none, fresh] = list('A1,111,Tea,,100,5', 'A1X,,Tea,,100,0', 'A9,999,Cup,,100,5')
  expect(placeOf(r, [known({})]).more?.id).toBe('k1')
  expect(placeOf(fresh, [known({})])).toEqual({})
  expect(placeOf({ ...none, sku: 'A1' }, [known({})])).toEqual({ skip: 'In the inventory already.' })
  expect(placeOf({ ...r, sku: '' }, [known({})]).more?.id).toBe('k1') // found by its barcode
  expect(placeOf({ ...r, sku: 'NEW' }, [known({})]).problem).toBe('This barcode belongs to Tea (A1).')
  expect(placeOf(r, [known({}), known({ id: 'k2', sku: 'B2', name: 'Mug', barcode: '111' }), ]).more?.id).toBe('k1')
  // A deleted item comes back with the list.
  expect(placeOf(r, [known({ active: false })]).more?.active).toBe(false)
  expect(placeOf({ ...none, sku: 'A1' }, [known({ active: false })]).more?.id).toBe('k1')
  expect(placeOf(r, [known({ active: false, trackExpiry: true })]).problem).toContain('was deleted')
  for (const [p, why] of [[{ trackExpiry: true }, 'expiry date'], [{ serialized: true }, 'serial numbers'], [{ soldByWeight: true }, 'sold loose'], [{ kind: 'bundle' }, 'no stock of its own']] as const) expect(placeOf(r, [known(p)]).skip).toContain(why)
})

test('a list that was uploaded before does not ask for its tags again', () => {
  const k: Known = { id: 'k1', productId: 'p1', photo: null, name: 'Tea', label: 'Big', sku: 'A1', barcode: null, kind: 'standard', soldByWeight: false, trackExpiry: false, serialized: false, stores: [], active: true, onHand: 2000 }
  const [r, more, none] = tagged(`A1,,${E(1)} ${E(2)},Tea,Big,pc,100,2`, `B1,,${E(3)},Mug,,pc,100,2`, 'C1,,,Cup,,pc,100,2')
  const own = 'Tea, Big (A1)'
  expect(alreadyIn(r, k, new Map([[E(1), own], [E(2), own]]))).toBe(true)
  expect(alreadyIn(r, k, new Map([[E(1), own]]))).toBe(false)
  expect(alreadyIn(r, k, new Map([[E(1), own], [E(2), 'Mug (B1)']]))).toBe(false)
  expect(alreadyIn(more, k, new Map([[E(3), own]]))).toBe(false) // one more piece came
  expect(alreadyIn(none, k, new Map())).toBe(false)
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
  const rows = readList(readFileSync(new URL('30-items-20-stock.csv', at), 'utf8')), files = readdirSync(new URL('pictures', at))
  expect(rows).toHaveLength(30)
  expect(groupSizes(rows)).toHaveLength(30)
  for (const r of rows) {
    expect(r.problem).toBe('')
    expect(r.stock).toBe(20_000)
    expect(r.sku).toMatch(/^(?=.*[A-Z])(?=.*\d)[A-Z0-9-]+$/)
    expect(files).toContain(pictureFor(r, files))
    expect([...r.barcode.padStart(13, '0')].reduce((s, d, i) => s + Number(d) * (i % 2 ? 3 : 1), 0) % 10).toBe(0)
    expect(scaleLabel(r.barcode)).toBeNull()
  }
})

const item = (active: boolean, onHand: number): Known => ({ id: 'v', productId: 'p', photo: null, name: 'Tea', label: '', sku: 'A1', barcode: null, kind: 'standard', soldByWeight: false, trackExpiry: false, serialized: false, active, onHand, stores: [{ storeId: 'isb', onHand }, { storeId: 'lhr', onHand: 3000 }] })

test('a list that is opened again leaves out what has stock already, unless it names the new pieces', () => {
  const [bare, named, none] = readList('SKU,EPC,Description,Price,Stock\nA1,,Tea,1,2\nA1x,E28011700000000000000001 E28011700000000000000002,Tea,1,2\nA1y,,Tea,1,0')
  expect(inStockAlready(bare, item(true, 20_000), 'isb')).toBe(true)
  expect(inStockAlready(bare, item(true, 20_000), 'another store')).toBe(false)
  for (const k of [undefined, item(true, 0), item(false, 20_000)]) expect(inStockAlready(bare, k, 'isb')).toBe(false)
  expect(inStockAlready(named, item(true, 20_000), 'isb')).toBe(false)
  expect(inStockAlready(none, item(true, 20_000), 'isb')).toBe(false)
})

test('a line that someone else put in meanwhile is not added a second time', () => {
  expect(addedMeanwhile(undefined, item(true, 20_000), 'isb')).toBe('Added at another computer. 20 in stock now.')
  expect(addedMeanwhile(item(false, 0), item(true, 20_000), 'isb')).toBe('Added at another computer. 20 in stock now.')
  expect(addedMeanwhile(item(true, 5000), item(true, 25_000), 'isb')).toBe('Its stock went from 5 to 25 at another computer, so nothing was added here.')
  // Nothing happened, a sale took some, or it is back without its pieces: they still have to go in.
  for (const [was, now] of [[undefined, undefined], [item(false, 0), item(false, 0)], [item(true, 5000), item(true, 5000)], [item(true, 5000), item(true, 4000)], [item(false, 0), item(true, 0)], [item(false, 37_000), item(true, 37_000)]]) expect(addedMeanwhile(was, now, 'isb')).toBe('')
})
