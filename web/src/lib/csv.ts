import { cleanEpc } from './epc'
import { parseMoney, parseQty, qty } from './format'
import type { Dupe } from './pieces'

// Reading a list of items that someone made in Excel and saved as CSV.

/** Splits a CSV file into cells. Excel separates them with a comma, a semicolon or a tab, depending on the country the computer is set to. */
export function parseCsv(text: string): string[][] {
  const t = text.replace(/^\ufeff/, '')
  const firstLine = t.slice(0, t.search(/[\r\n]/) < 0 ? undefined : t.search(/[\r\n]/)).replace(/"[^"]*"/g, '')
  const by = [',', ';', '\t'].map((c) => [c, firstLine.split(c).length] as const).sort((a, b) => b[1] - a[1])[0][0]
  const rows: string[][] = []
  let row: string[] = [], cell = '', inside = false
  for (let i = 0; i < t.length; i++) {
    const c = t[i]
    if (inside) {
      if (c !== '"') cell += c
      else if (t[i + 1] === '"') { cell += '"'; i++ }
      else inside = false
    } else if (c === '"' && cell.trim() === '') { inside = true; cell = '' }
    else if (c === by) { row.push(cell.trim()); cell = '' }
    else if (c === '\n' || c === '\r') {
      if (c === '\r' && t[i + 1] === '\n') i++
      row.push(cell.trim()); rows.push(row); row = []; cell = ''
    } else cell += c
  }
  if (cell !== '' || row.length) { row.push(cell.trim()); rows.push(row) }
  return rows.filter((r) => r.some((c) => c !== ''))
}

/** The columns of the list, with the other names people give them. */
const COLUMNS = {
  sku: ['sku', 'stock code', 'code', 'item code', 'plu'], barcode: ['barcode', 'bar code', 'ean', 'upc'], epc: ['epc', 'epcs', 'epc code', 'rfid', 'rfid tag', 'tag', 'tags'], name: ['description', 'name', 'item', 'product', 'item name'], dept: ['department', 'dept'], category: ['category', 'sub category'],
  size: ['size', 'size or colour', 'size or color', 'variation'], unit: ['unit'], cost: ['cost', 'cost each', 'cost price'], price: ['price', 'regular price', 'sale price', 'selling price'], stock: ['stock', 'in stock', 'qty in stock', 'qty', 'quantity'],
  reorder: ['reorder point', 'reorder at'], supplier: ['supplier'], tax: ['tax', 'taxable'], bin: ['location', 'bin', 'shelf'], picture: ['picture', 'photo', 'image', 'thumbnail'],
} as const
type Column = keyof typeof COLUMNS
export const HEADS = ['SKU', 'Barcode', 'EPC', 'Description', 'Department', 'Category', 'Size', 'Unit', 'Cost', 'Price', 'Stock', 'Reorder point', 'Supplier', 'Tax', 'Location', 'Picture']

export type ListRow = {
  line: number; sku: string; barcode: string; name: string; dept: string; category: string; size: string; unit: string; cost: number | null; price: number | null; stock: number; reorder: number; supplier: string; tax: string; bin: string; picture: string
  /** The EPCs in the file, each once. */
  epcs: string[]
  /** EPCs in the file that another piece has already. They are left out, and those pieces have to be read. */
  dupes: Dupe[]
  /** Sold by weight or length, so there are no single pieces to put a tag on. */
  loose: boolean
  /** Why this line cannot be used, or "". */
  problem: string
}

const LOOSE = /^(kgs?|kilos?|g|gms?|grams?|m|mtr|met(er|re)s?|ya?r?ds?)$/i
/** The server takes this many pieces of one item at a time. */
export const MOST_PIECES = 2000

/** The EPCs in one cell: several with a space, a comma or a line between them, or one written in groups of four. */
function epcsOf(cell: string): { epcs: string[]; problem: string } {
  const parts = cell.split(/[\s,;|/]+/).filter(Boolean)
  if (!parts.length) return { epcs: [], problem: '' }
  if (parts.some((p) => /^[\d.]+E\+\d+$/i.test(p))) return { epcs: [], problem: 'Excel cut this EPC short. In Excel, make the column “Text” and enter it again.' }
  const whole = cleanEpc(cell)
  if (whole && parts.every((p) => p.length < 24)) return { epcs: [whole], problem: '' }
  const wrong = parts.find((p) => !cleanEpc(p))
  return wrong ? { epcs: [], problem: `“${wrong.length > 30 ? wrong.slice(0, 30) + '…' : wrong}” is not an EPC. An EPC is 24 letters and digits, 0-9 and A-F.` } : { epcs: parts.map((p) => cleanEpc(p)!), problem: '' }
}

/** The items in a CSV file. Throws when the file is not such a list at all. */
export function readList(text: string): ListRow[] {
  const [heads, ...rows] = parseCsv(text)
  const at = {} as Partial<Record<Column, number>>
  heads?.forEach((h, i) => { const k = (Object.keys(COLUMNS) as Column[]).find((c) => (COLUMNS[c] as readonly string[]).includes(h.toLowerCase())); if (k && at[k] === undefined) at[k] = i })
  if (at.name === undefined || at.price === undefined) throw new Error('The first line of the file must name the columns, with at least “Description” and “Price”.')
  if (!rows.length) throw new Error('There are no items in this file, only the names of the columns.')
  const seen = new Map<string, number>()
  // One item can take many lines, one for each piece: the same SKU again with another EPC. "said" is what each line has as its stock.
  const list: ListRow[] = [], said = new Map<ListRow, { line: number; stock: number | null; pieces: number }[]>()
  const parsed = rows.map((r, n) => {
    const get = (k: Column) => (at[k] === undefined ? '' : (r[at[k]!] ?? '')).replace(/^'/, '')
    const row: ListRow = {
      line: n + 2, sku: get('sku').toUpperCase(), barcode: get('barcode').toUpperCase(), name: get('name'), dept: get('dept'), category: get('category'), size: get('size'), unit: get('unit') || 'pc',
      cost: get('cost') === '' ? null : parseMoney(get('cost')), price: parseMoney(get('price')), stock: get('stock') === '' ? 0 : parseQty(get('stock')) ?? NaN, epcs: [], dupes: [], loose: false, reorder: get('reorder') === '' ? 0 : parseQty(get('reorder')) ?? NaN,
      supplier: get('supplier'), tax: get('tax'), bin: get('bin'), picture: get('picture'), problem: '',
    }
    const tags = epcsOf(get('epc'))
    row.epcs = tags.epcs
    const part = { line: row.line, stock: get('stock') === '' ? null : row.stock, pieces: tags.epcs.length }
    const first = part.pieces ? list.find((x) => (row.sku ? x.sku === row.sku : !!row.barcode && x.barcode === row.barcode) && (!row.name || (x.name === row.name && x.size === row.size))) : undefined
    if (first) {
      first.epcs.push(...row.epcs); said.get(first)!.push(part)
      return null
    }
    said.set(row, [part]); list.push(row)
    const twice = [row.sku && 'SKU ' + row.sku, row.barcode && 'Barcode ' + row.barcode].filter((c) => c && seen.has(c))
    for (const c of [row.sku && 'SKU ' + row.sku, row.barcode && 'Barcode ' + row.barcode]) if (c && !seen.has(c)) seen.set(c, row.line)
    row.problem = !row.name ? 'It has no description.' : row.price === null ? 'The price is not a number.' : get('cost') !== '' && row.cost === null ? 'The cost is not a number.'
      : Number.isNaN(row.stock) || row.stock < 0 ? 'The stock is not a number.' : Number.isNaN(row.reorder) || row.reorder < 0 ? 'The reorder point is not a number.'
      : /^[\d.,]+E\+\d+$/.test(row.barcode) ? 'Excel cut this barcode short. In Excel, make the column “Text” and type it again.' : twice.length ? `${twice[0]} is already on line ${seen.get(twice[0] as string)}.` : tags.problem
    return row
  }).filter((r): r is ListRow => !!r)
  // The same EPC twice: the first piece keeps it.
  const has = new Map<string, ListRow>()
  for (const row of parsed) {
    const parts = said.get(row)!, stocks = parts.map((p) => p.stock).filter((s) => s !== null)
    if (!row.problem && parts.some((p) => p.pieces)) {
      // Every line counts its own pieces, or one number stands for all of them. An empty stock is as many as there are EPCs.
      if (stocks.length < parts.length || parts.some((p) => p.stock !== p.pieces * 1000)) {
        const other = parts.find((p) => p.stock !== null && p.stock !== stocks[0])
        if (other) row.problem = `Line ${other.line} says ${qty(other.stock!)} in stock, and line ${parts[0].line} says ${qty(stocks[0]!)}.`
        row.stock = stocks[0] ?? row.epcs.length * 1000
      } else row.stock = row.epcs.length * 1000
      if (!row.problem && row.epcs.length * 1000 > row.stock) row.problem = `It has ${row.epcs.length} EPCs, but ${qty(row.stock)} in stock.`
    }
    row.loose = !row.epcs.length && (row.stock % 1000 !== 0 || LOOSE.test(row.unit))
    if (!row.problem && !row.loose && row.stock > MOST_PIECES * 1000) row.problem = `At most ${qty(MOST_PIECES * 1000)} pieces go in at a time. Use two lists.`
    row.epcs = row.epcs.filter((epc) => {
      const by = has.get(epc)
      if (by) row.dupes.push({ epc, of: by === row ? 'another piece of this item' : `${calledRow(by)}, line ${by.line} of this file` })
      else has.set(epc, row)
      return !by
    })
  }
  return parsed
}

export const calledRow = (r: Pick<ListRow, 'name' | 'size' | 'sku'>) => r.name + (r.size ? `, ${r.size}` : '') + (r.sku ? ` (${r.sku})` : '')

/** An item that is in the inventory already, as the server describes it. */
export type Known = { id: string; productId: string; photo: string | null; name: string; label: string; sku: string; barcode: string | null; kind: string; soldByWeight: boolean; trackExpiry: boolean; serialized: boolean; active: boolean; onHand: number; stores: { storeId: string; onHand: number }[] }
/** Whether all the pieces of a line are in the inventory already, on this same item. Then the list was uploaded before, and nobody has to read them again. */
export const alreadyIn = (r: ListRow, k: Known, taken: Map<string, string>) => {
  const all = [...r.epcs, ...r.dupes.map((d) => d.epc)]
  return all.length > 0 && all.length * 1000 === r.stock && all.every((e) => taken.get(e) === calledRow({ name: k.name, size: k.label, sku: k.sku }))
}
/** What a line is about: a new item, more stock of one that is there, a deleted one that comes back, or something that is left as it is. */
export function placeOf(r: ListRow, known: Known[]): { more?: Known; skip?: string; problem?: string } {
  const own = r.sku ? known.find((k) => k.sku.toUpperCase() === r.sku) : undefined, by = r.barcode ? known.find((k) => k.barcode?.toUpperCase() === r.barcode || k.sku.toUpperCase() === r.barcode) : undefined
  const k = own ?? by
  if (!k) return {}
  const other = own ? (by && by.id !== own.id ? by : undefined) : r.sku ? by : undefined
  if (other) return { problem: `This barcode belongs to ${other.name} (${other.sku}).` }
  if (!r.stock && k.active) return { skip: 'In the inventory already.' }
  const no = k.kind !== 'standard' ? 'In the inventory already. It has no stock of its own.' : k.soldByWeight || r.loose ? 'In the inventory already. Use “Add stock” for goods sold loose.'
    : k.trackExpiry ? 'In the inventory already. Use “Add stock”, it needs an expiry date.' : k.serialized ? 'In the inventory already. Use “Add stock”, it needs serial numbers.' : ''
  // A deleted item comes back with the list, unless the list cannot give it its stock.
  if (no && !k.active && r.stock) return { problem: 'This item was deleted, and a list cannot add stock to it. Put it back in Inventory: Select, “Show only deleted”, then Put back.' }
  return no && k.active ? { skip: no } : { more: k }
}

/** What one store has of an item. */
export const onHandAt = (k: Known | undefined, storeId: string) => k?.stores.find((s) => s.storeId === storeId)?.onHand ?? 0
/**
 * Whether a line may be about pieces that are in already: its item has stock in this store, and the list names no EPCs that could tell.
 * That is what a list looks like when it is opened again after a break, or at a second computer.
 */
export const inStockAlready = (r: Pick<ListRow, 'stock' | 'epcs' | 'dupes'>, k: Known | undefined, storeId: string) => !!k?.active && onHandAt(k, storeId) > 0 && r.stock > 0 && !r.epcs.length && !r.dupes.length

/**
 * What to say of a line that someone else put in at another computer after this list was checked, or nothing.
 * Adding it here too would count its pieces twice. An item that is back but has no more stock than before still needs its pieces.
 */
export function addedMeanwhile(was: Known | undefined, now: Known | undefined, storeId: string): string {
  const had = onHandAt(was, storeId), has = onHandAt(now, storeId)
  if (!now?.active || has <= had) return ''
  return was?.active ? `Its stock went from ${qty(had)} to ${qty(has)} at another computer, so nothing was added here.` : `Added at another computer. ${qty(has)} in stock now.`
}

/** Lines with the same description are the sizes of one item, so they are entered together. */
export function groupSizes(rows: ListRow[]): ListRow[][] {
  const items = new Map<string, ListRow[]>()
  for (const r of rows) {
    const key = r.size ? `${r.dept}|${r.name}`.toLowerCase() : `line ${r.line}`
    const same = items.get(key)
    if (same && same.every((x) => x.size.toLowerCase() !== r.size.toLowerCase())) same.push(r)
    else items.set(same ? `line ${r.line}` : key, [r])
  }
  return [...items.values()]
}

/** Which of the chosen pictures belongs to a line: the one it names, or else one called after its SKU or its barcode. */
export function pictureFor(r: ListRow, names: string[]): string | undefined {
  const plain = (s: string) => s.toLowerCase().replace(/^.*[\\/]/, '').replace(/\.(jpe?g|png|webp|gif|bmp)$/, '')
  return [r.picture, r.sku, r.barcode].filter(Boolean).map(plain).map((want) => names.find((n) => plain(n) === want)).find(Boolean)
}
