// One item as the Inventory window and New Item Entry hold it while it is being typed, and how it goes to the server.
import { mulDiv, withoutTax } from '../lib/pricing'

export type Linked = { id: string; name: string } | null
type SavedVariant = {
  id: string; label: string; sku: string; barcode: string | null; price: number; cost: number | null; reorderPoint: number; reorderQty: number; active: boolean; bin: string; price2: number; price3: number; price4: number; break2: number; break3: number; break4: number
  epcs: number; epc: string | null; baseStock: number; caseQty: number; case: Linked; substitute: Linked; tagAlong: Linked; shipWeight: number; commissionType: string; commission: number; maxCommission: number; updatedAt: string | null
  sale: { price: number; fromDate: string | null; toDate: string | null } | null; bonus: { buyQty: number; getQty: number } | null
}
export type SavedItem = {
  id: string; name: string; categoryId: string; taxRateId: string; kind: string; unit: string; soldByWeight: boolean; trackExpiry: boolean; trackRfid: boolean; serialized: boolean; notes: string; active: boolean; subCategory: string; serviceType: string; saleMessage: string; receiptMessage: string; picture: string
  suppliers: { supplierId: string; name: string; code: string; cost: number }[]; variants: SavedVariant[]; contents: { variantId: string; qty: number; sku: string; name: string }[]; prices: { variantId: string; level: number; price: number; at: string; by: string | null }[]
}

export type SizeForm = {
  key: string; id: string | null; label: string; sku: string; barcode: string; price: number | null; cost: number | null; reorderPoint: number; reorderQty: number; active: boolean; bin: string; prices: [number, number, number]; breaks: [number, number, number]
  baseStock: number; caseQty: number; case: Linked; substitute: Linked; tagAlong: Linked; shipWeight: number; commissionType: string; commission: number; maxCommission: number
  salePrice: number; saleFrom: string; saleTo: string; bonusBuy: number; bonusGet: number; inStock: number | null
  /** For a new item: the EPCs read from its pieces. */
  tags?: string[]
}
export type ItemForm = {
  name: string; categoryId: string; subCategory: string; taxRateId: string; kind: string; serviceType: string; unit: string; soldByWeight: boolean; trackExpiry: boolean; trackRfid: boolean; serialized: boolean; notes: string; saleMessage: string; receiptMessage: string; picture: string; active: boolean
  suppliers: { supplierId: string; name: string; code: string; cost: number | null }[]; contents: { variantId: string; name: string; qty: number | null }[]; variants: SizeForm[]
}

export const newSize = (p: Partial<SizeForm> = {}): SizeForm => ({
  id: null, label: '', sku: '', barcode: '', price: null, cost: null, reorderPoint: 0, reorderQty: 0, active: true, bin: '', prices: [0, 0, 0], breaks: [0, 0, 0], baseStock: 0, caseQty: 0, case: null, substitute: null, tagAlong: null, shipWeight: 0, commissionType: '', commission: 0, maxCommission: 0,
  salePrice: 0, saleFrom: '', saleTo: '', bonusBuy: 0, bonusGet: 0, inStock: null, ...p, key: crypto.randomUUID(),
})
export const newItem = (): ItemForm => ({ name: '', categoryId: '', subCategory: '', taxRateId: '', kind: 'standard', serviceType: '', unit: 'pc', soldByWeight: false, trackExpiry: false, trackRfid: true, serialized: false, notes: '', saleMessage: '', receiptMessage: '', picture: '', active: true, suppliers: [], contents: [], variants: [newSize()] })

export const toForm = (d: SavedItem): ItemForm => ({
  name: d.name, categoryId: d.categoryId, subCategory: d.subCategory, taxRateId: d.taxRateId, kind: d.kind, serviceType: d.serviceType, unit: d.unit, soldByWeight: d.soldByWeight, trackExpiry: d.trackExpiry, trackRfid: d.trackRfid, serialized: d.serialized, notes: d.notes ?? '', saleMessage: d.saleMessage, receiptMessage: d.receiptMessage, picture: d.picture, active: d.active,
  suppliers: d.suppliers.map((s) => ({ ...s })), contents: d.contents.map((c) => ({ variantId: c.variantId, name: c.name, qty: c.qty })),
  variants: d.variants.map((v) => ({ ...newSize(), key: v.id, id: v.id, label: v.label, sku: v.sku, barcode: v.barcode ?? '', price: v.price, cost: v.cost, reorderPoint: v.reorderPoint, reorderQty: v.reorderQty, active: v.active, bin: v.bin, prices: [v.price2, v.price3, v.price4], breaks: [v.break2, v.break3, v.break4],
    baseStock: v.baseStock, caseQty: v.caseQty, case: v.case, substitute: v.substitute, tagAlong: v.tagAlong, shipWeight: v.shipWeight, commissionType: v.commissionType, commission: v.commission, maxCommission: v.maxCommission,
    salePrice: v.sale?.price ?? 0, saleFrom: v.sale?.fromDate ?? '', saleTo: v.sale?.toDate ?? '', bonusBuy: v.bonus?.buyQty ?? 0, bonusGet: v.bonus?.getQty ?? 0 })),
})

/** A copy for "Clone": the same item without what must be its own, such as the stock code, the barcode and the stock. */
export const cloneOf = (f: ItemForm): ItemForm => ({ ...f, active: true, variants: f.variants.filter((v) => v.active).map((v) => newSize({ ...v, id: null, sku: '', barcode: '', inStock: null })) })

/** A deleted item that comes back with a list. What the list says is newer than what was on file; what it leaves empty stays as it was. */
export function broughtBack(old: ItemForm, id: string, line: { name: string; label: string; barcode: string; price: number | null; cost: number | null; reorderPoint: number; bin: string }, item: Partial<ItemForm>): ItemForm {
  // When other sizes of it are still being sold, only this size is changed.
  const whole = !old.active
  return { ...old, ...(whole ? { name: line.name, ...item } : {}), active: true, variants: old.variants.map((v) => (v.id !== id ? v : { ...v, active: true, label: line.label || v.label, barcode: line.barcode || v.barcode, price: line.price ?? v.price, cost: line.cost || v.cost, reorderPoint: line.reorderPoint || v.reorderPoint, bin: line.bin || v.bin })) }
}

const NONE = '00000000-0000-0000-0000-000000000000'
/** What the server is told. The picture goes only when it was changed, because it is the one heavy thing. */
export const itemBody = (f: ItemForm, before?: ItemForm) => ({
  ...f, supplierId: f.suppliers[0]?.supplierId ?? null, picture: f.picture === (before?.picture ?? '') ? null : f.picture, suppliers: f.suppliers.map((s) => ({ supplierId: s.supplierId, code: s.code, cost: s.cost ?? 0 })), contents: f.kind === 'bundle' ? f.contents.map((c) => ({ variantId: c.variantId, qty: c.qty })) : null,
  variants: f.variants.map((v) => ({
    id: v.id, label: v.label, sku: v.sku, barcode: v.barcode || null, price: v.price, cost: v.cost, reorderPoint: v.reorderPoint, reorderQty: v.reorderQty, active: v.active, inStock: v.inStock, tags: v.tags, bin: v.bin, price2: v.prices[0], price3: v.prices[1], price4: v.prices[2], break2: v.breaks[0], break3: v.breaks[1], break4: v.breaks[2],
    baseStock: v.baseStock, caseQty: v.caseQty, caseId: v.case?.id ?? NONE, substituteId: v.substitute?.id ?? NONE, tagAlongId: v.tagAlong?.id ?? NONE, shipWeight: v.shipWeight, commissionType: v.commissionType, commission: v.commission, maxCommission: v.maxCommission,
    salePrice: v.salePrice, saleFrom: v.salePrice ? v.saleFrom || null : null, saleTo: v.salePrice ? v.saleTo || null : null, bonusBuy: v.bonusBuy, bonusGet: v.bonusBuy ? v.bonusGet : 0,
  })),
})
/** What still has to be filled in before it can be saved, in words for the screen. */
export function itemProblem(f: ItemForm): string {
  if (!f.name.trim()) return 'Type a description.'
  if (!f.categoryId) return 'Choose a department.'
  if (!f.taxRateId) return 'Choose the tax. Pick “No tax” if none applies.'
  if (f.variants.some((v) => v.price === null)) return f.variants.length > 1 ? 'Every size needs a price.' : 'Type the regular price.'
  if (f.kind === 'bundle' && !f.contents.length) return 'A kit needs at least one item inside.'
  if (f.contents.some((c) => !c.qty)) return 'Say how many of each item are in the kit.'
  return ''
}

/** The share of the price before tax that is left after the cost, in hundredths of a percent, as the reports count it. Below zero at a loss.
 *  taxBp is the tax inside the price: 0 when there is none in it, null while it is not known. */
export function marginOf(price: number | null, cost: number | null, taxBp: number | null): number | null {
  if (!price || price <= 0 || cost === null || taxBp === null) return null
  const net = withoutTax(price, taxBp)
  return net > 0 ? mulDiv(net - cost, 10000, net) : null
}
/** A price that leaves that margin after the tax inside it, rounded up to whole rupees. */
export function priceFor(cost: number, marginBp: number, taxBp: number): number {
  const top = BigInt(cost) * BigInt(10000 + taxBp), under = BigInt(Math.max(1, 10000 - Math.min(marginBp, 9900))) * 100n
  return Number((top + under - 1n) / under) * 100
}

/** The kinds in the "Item Type" list. Each stands for a few settings of the item. */
export const TYPES: [string, string, Partial<ItemForm>][] = [
  ['STOCK', 'STOCK', { kind: 'standard', soldByWeight: false, serialized: false, trackRfid: true, unit: 'pc' }], ['MATRIX', 'MATRIX (sizes and colours)', { kind: 'standard', soldByWeight: false, serialized: false, trackRfid: true, unit: 'pc' }],
  ['KIT', 'KIT (several items sold as one)', { kind: 'bundle', soldByWeight: false, serialized: false, trackRfid: false, trackExpiry: false, unit: 'pc' }], ['SERIAL', 'SERIAL (each piece has a serial number)', { kind: 'standard', soldByWeight: false, serialized: true, trackRfid: true, unit: 'pc' }],
  ['WEIGHED', 'WEIGHED (sold by weight or length)', { kind: 'standard', soldByWeight: true, serialized: false, trackRfid: false, unit: 'kg' }], ['SERVICE', 'SERVICE', { kind: 'service', serviceType: 'service' }], ['NON-STOCK', 'NON-STOCK', { kind: 'service', serviceType: 'non-stock' }],
  ['SHIPPING', 'SHIPPING', { kind: 'service', serviceType: 'shipping' }], ['RENTAL', 'RENTAL', { kind: 'service', serviceType: 'rental' }], ['ADMISSION', 'ADMISSION', { kind: 'service', serviceType: 'admission' }],
]
export const typeOf = (x: { kind: string; serviceType?: string; serialized?: boolean; soldByWeight?: boolean; sizes?: number }) =>
  x.kind === 'bundle' ? 'KIT' : x.kind === 'service' ? (x.serviceType || 'service').toUpperCase() : x.serialized ? 'SERIAL' : x.soldByWeight ? 'WEIGHED' : (x.sizes ?? 1) > 1 ? 'MATRIX' : 'STOCK'

/** "12*3+50" typed into the little calculator. Null when it is not a sum. Written out because the page may not run text as code. */
export function calc(text: string): number | null {
  const parts = text.replace(/[\s,]/g, '').replaceAll('×', '*').replaceAll('÷', '/').replaceAll('−', '-').match(/\d+(?:\.\d+)?|\.\d+|[-+*/()%]/g) ?? []
  if (!parts.length || parts.join('') !== text.replace(/[\s,]/g, '').replaceAll('×', '*').replaceAll('÷', '/').replaceAll('−', '-')) return null
  let i = 0
  const one = (): number => {
    const t = parts[i++]
    let n: number
    if (t === '-') return -one()
    if (t === '(') { n = sum(); if (parts[i++] !== ')') throw 0 } else { n = Number(t); if (t === undefined || Number.isNaN(n)) throw 0 }
    while (parts[i] === '%') { i++; n /= 100 }
    return n
  }
  const times = (): number => { let n = one(); while (parts[i] === '*' || parts[i] === '/') n = parts[i++] === '*' ? n * one() : n / one(); return n }
  const sum = (): number => { let n = times(); while (parts[i] === '+' || parts[i] === '-') n = parts[i++] === '+' ? n + times() : n - times(); return n }
  try { const n = sum(); return i === parts.length && Number.isFinite(n) ? n : null } catch { return null }
}
