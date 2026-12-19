import { parseMoney, parseQty } from './format'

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
  sku: ['sku', 'stock code', 'code', 'item code', 'plu'], barcode: ['barcode', 'bar code', 'ean', 'upc'], name: ['description', 'name', 'item', 'product', 'item name'], dept: ['department', 'dept'], category: ['category', 'sub category'],
  size: ['size', 'size or colour', 'size or color', 'variation'], unit: ['unit'], cost: ['cost', 'cost each', 'cost price'], price: ['price', 'regular price', 'sale price', 'selling price'], stock: ['stock', 'in stock', 'qty in stock', 'qty', 'quantity'],
  reorder: ['reorder point', 'reorder at'], supplier: ['supplier'], tax: ['tax', 'taxable'], bin: ['location', 'bin', 'shelf'], picture: ['picture', 'photo', 'image', 'thumbnail'],
} as const
type Column = keyof typeof COLUMNS
export const HEADS = ['SKU', 'Barcode', 'Description', 'Department', 'Category', 'Size', 'Unit', 'Cost', 'Price', 'Stock', 'Reorder point', 'Supplier', 'Tax', 'Location', 'Picture']

export type ListRow = {
  line: number; sku: string; barcode: string; name: string; dept: string; category: string; size: string; unit: string; cost: number | null; price: number | null; stock: number; reorder: number; supplier: string; tax: string; bin: string; picture: string
  /** Why this line cannot be used, or "". */
  problem: string
}

/** The items in a CSV file. Throws when the file is not such a list at all. */
export function readList(text: string): ListRow[] {
  const [heads, ...rows] = parseCsv(text)
  const at = {} as Partial<Record<Column, number>>
  heads?.forEach((h, i) => { const k = (Object.keys(COLUMNS) as Column[]).find((c) => (COLUMNS[c] as readonly string[]).includes(h.toLowerCase())); if (k && at[k] === undefined) at[k] = i })
  if (at.name === undefined || at.price === undefined) throw new Error('The first line of the file must name the columns, with at least “Description” and “Price”.')
  if (!rows.length) throw new Error('There are no items in this file, only the names of the columns.')
  const seen = new Map<string, number>()
  return rows.map((r, n) => {
    const get = (k: Column) => (at[k] === undefined ? '' : (r[at[k]!] ?? '')).replace(/^'/, '')
    const row: ListRow = {
      line: n + 2, sku: get('sku').toUpperCase(), barcode: get('barcode').toUpperCase(), name: get('name'), dept: get('dept'), category: get('category'), size: get('size'), unit: get('unit') || 'pc',
      cost: get('cost') === '' ? null : parseMoney(get('cost')), price: parseMoney(get('price')), stock: get('stock') === '' ? 0 : parseQty(get('stock')) ?? NaN, reorder: get('reorder') === '' ? 0 : parseQty(get('reorder')) ?? NaN,
      supplier: get('supplier'), tax: get('tax'), bin: get('bin'), picture: get('picture'), problem: '',
    }
    const twice = [row.sku && 'SKU ' + row.sku, row.barcode && 'Barcode ' + row.barcode].filter((c) => c && seen.has(c))
    for (const c of [row.sku && 'SKU ' + row.sku, row.barcode && 'Barcode ' + row.barcode]) if (c && !seen.has(c)) seen.set(c, row.line)
    row.problem = !row.name ? 'It has no description.' : row.price === null ? 'The price is not a number.' : get('cost') !== '' && row.cost === null ? 'The cost is not a number.'
      : Number.isNaN(row.stock) || row.stock < 0 ? 'The stock is not a number.' : Number.isNaN(row.reorder) || row.reorder < 0 ? 'The reorder point is not a number.'
      : /^[\d.,]+E\+\d+$/.test(row.barcode) ? 'Excel cut this barcode short. In Excel, make the column “Text” and type it again.' : twice.length ? `${twice[0]} is already on line ${seen.get(twice[0] as string)}.` : ''
    return row
  })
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
