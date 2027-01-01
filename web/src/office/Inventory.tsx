import { useEffect, useMemo, useState, type ReactNode } from 'react'
import { ChevronUp, Copy, FileUp, Nfc, PackageMinus, PackagePlus, PackageSearch, Plus, Printer, RotateCcw, Trash2 } from 'lucide-react'
import { api, query, useApi } from '../lib/api'
import { useLiveApi } from '../lib/live'
import { Barcode } from '../lib/barcode'
import { Group, LEVELS, PhotoBox } from '../lib/client'
import { count, dateTime, day, money, percent, plural, qty, rs } from '../lib/format'
import type { GridCol } from '../lib/grid'
import type { Mark } from '../lib/levels'
import { useSearchParams } from '../lib/nav'
import { ticksSaved } from '../lib/pick'
import { Btn, Check, Empty, Field, FormModal, IntBox, ItemPicker, itemName, MoneyBox, Notice, PAGE, Pager, PercentBox, QtyBox, Table, Tag, usePrint, useToast, useTry } from '../lib/ui'
import { CategorySelect, type Category } from './category'
import { CheckStock, Thumb } from './CheckStock'
import { ImportItems } from './ImportItems'
import { cloneOf, itemBody, itemProblem, marginOf, newSize, priceFor, toForm, typeOf, type ItemForm, type Linked, type SavedItem, type SizeForm } from './item'
import { LabelDialog, PriceDialog, type LabelItem } from './labels'
import { leftText, useLeaving } from './Leaving'
import { KitBox, NewItem, rateName, useTaxInside, type Rate } from './NewItem'
import { PiecesDone } from './Pieces'
import { useSession, StoreField, useOneStore } from './session'
import { AddStock, flagTag, markTag, moveName, statusTag } from './Stock'
import { SELECTING, allRows, Browse, CloseTool, commonTools, DeleteRows, HelpBox, ListSheet, RecordWindow, SaveBar, saveCsv, useRecord, useSheet, type Flagged, type Sheet } from './window'

// The INVENTORY window: Browse, Detail, Sales, Pricing, Ordering, Notes, Matrix, Kit and Special, as Retail Plus has them,
// and one tab it never had: EPC, with every single piece.

type Row = Flagged & {
  productId: string; name: string; sku: string; barcode: string | null; label: string; kind: string; serviceType: string; serialized: boolean; soldByWeight: boolean; unit: string; subCategory: string; caseQty: number; bin: string; price: number; price2: number; price3: number; price4: number
  break2: number; break3: number; break4: number; reorderPoint: number; reorderQty: number; baseStock: number; shipWeight: number; commissionType: string; commission: number; maxCommission: number; updatedAt: string | null; active: boolean; sizes: number; dept: string; deptColour: string; supplier: string | null; supplierCode: string | null
  taxNumber: number; taxBp: number; onHand: number; cost: number | null; avgCost: number | null; epcs: number; epc: string | null; onOrder: number; customerOrders: number; substitute: string | null; tagAlong: string | null; parent: string | null; photo: string | null; year?: { qty: number; gross: number }; moved?: { added: number; sold: number }; mark?: { mark: Mark; where: string }
}
type Answer = { total: number; rows: Row[]; years: { id: string; qty: number; gross: number }[]; moves: { id: string; added: number; sold: number }[]; marks: { id: string; mark: Mark; where: string }[] }
type Figures = { id: string; onHand: number; epcs: number; epc: string | null; stores: { id: string; name: string; onHand: number }[]; avgCost: number | null; onOrder: number; orderedOn: string | null; lastShipment: string | null; lastReceived: number | null; lastSupplier: string | null; lastSold: string | null; customerOrders: number; months: { month: number; qty: number; gross: number }[]; year: number; yearQty: number; yearGross: number; lastYearQty: number; lastYearGross: number }

const q0 = (n: number) => (n ? qty(n) : ''), m0 = (n: number | null) => (n ? money(n) : '')
const commissionText = (type: string, n: number) => (!type ? '' : type === 'fixed' ? money(n) : `${percent(n)} of ${type}`)
const EPC_COL: GridCol<Row> = { key: 'epc', head: 'EPC', w: 262, cell: (r) => (r.epc ? <span className="mono">{r.epc}{r.epcs > 1 && ` +${count(r.epcs - 1)}`}</span> : r.kind !== 'standard' || r.soldByWeight ? <span className="muted">—</span> : r.onHand >= 1000 ? <span className="short">none yet</span> : '') }
/** The picture, the codes, what was sold and is left, and whether that is low or too much. Then the columns in the order Retail Plus browses them. */
const cols = (zone: string, cost: boolean, taxInside: boolean): GridCol<Row>[] => [
  { key: 'photo', head: 'Photo', w: 56, mid: true, sort: false, cell: (r) => <Thumb id={r.productId} at={r.photo} name={r.name} colour={r.deptColour} /> }, { key: 'name', head: 'Description', w: 210, cell: (r) => r.name }, { key: 'size', head: 'Size', w: 92, cell: (r) => r.label },
  { key: 'code', head: 'SKU', w: 118, cell: (r) => <span className="mono">{r.sku}</span> }, { key: 'barcode', head: 'Barcode', w: 128, cell: (r) => <span className="mono">{r.barcode}</span> },
  { key: 'sold', head: 'Sold', w: 72, n: true, sort: false, cell: (r) => (r.kind !== 'standard' ? '' : qty(r.moved?.sold ?? 0)) }, { key: 'stock', head: 'In Stock', w: 84, n: true, cell: (r) => (r.kind !== 'standard' ? '' : <b className={r.onHand <= 0 ? 'short' : ''}>{qty(r.onHand)}</b>) }, { key: 'level', head: 'Level', w: 118, sort: false, cell: (r) => (r.mark ? markTag(r.mark.mark, r.mark.where) : r.kind === 'standard' && <Tag kind="good">OK</Tag>) }, EPC_COL,
  { key: 'dept', head: 'Dept', w: 130, cell: (r) => <span className="dept" style={{ ['--c' as string]: r.deptColour }}>{r.dept}</span> },
  { key: 'caseQty', head: 'Case Qty', w: 82, n: true, sort: false, cell: (r) => q0(r.caseQty) }, ...(cost ? [{ key: 'cost', head: 'Cost', w: 88, n: true, cell: (r: Row) => m0(r.cost) }] : []), { key: 'type', head: 'Item Type', w: 92, sort: false, cell: (r) => typeOf(r) }, { key: 'category', head: 'Category', w: 112, cell: (r) => r.subCategory },
  ...(cost ? [{ key: 'avg', head: 'Avg. Cost', w: 88, n: true, sort: false, cell: (r: Row) => m0(r.avgCost) }] : []), { key: 'price', head: 'Regular Price', w: 108, n: true, cell: (r) => <b>{money(r.price)}</b> }, { key: 'p2', head: 'Level 2', w: 84, n: true, sort: false, cell: (r) => m0(r.price2) }, { key: 'p3', head: 'Level 3', w: 84, n: true, sort: false, cell: (r) => m0(r.price3) }, { key: 'p4', head: 'Level 4', w: 84, n: true, sort: false, cell: (r) => m0(r.price4) },
  { key: 'b2', head: 'Break 2', w: 74, n: true, sort: false, cell: (r) => q0(r.break2) }, { key: 'b3', head: 'Break 3', w: 74, n: true, sort: false, cell: (r) => q0(r.break3) }, { key: 'b4', head: 'Break 4', w: 74, n: true, sort: false, cell: (r) => q0(r.break4) },
  ...(cost ? [{ key: 'margin', head: 'Margin', w: 76, n: true, sort: false, cell: (r: Row) => { const m = marginOf(r.price, r.cost || null, taxInside ? r.taxBp : 0); return m === null ? '' : <span className={m < 0 ? 'short' : ''}>{percent(Math.round(m / 10) * 10)}</span> } }] : []), { key: 'ytd', head: 'YTD Total', w: 88, n: true, sort: false, cell: (r) => q0(r.year?.qty ?? 0) }, { key: 'ytdg', head: 'YTD Gross', w: 100, n: true, sort: false, cell: (r) => m0(r.year?.gross ?? 0) },
  { key: 'base', head: 'Base Stock', w: 90, n: true, sort: false, cell: (r) => q0(r.baseStock) }, { key: 'onOrder', head: 'On Order', w: 82, n: true, sort: false, cell: (r) => q0(r.onOrder) }, { key: 'back', head: 'Back Orders', w: 98, n: true, sort: false, cell: (r) => q0(r.customerOrders) }, { key: 'supplier', head: 'Supplier', w: 160, cell: (r) => r.supplier }, { key: 'sc', head: 'Supplier Code', w: 116, sort: false, cell: (r) => r.supplierCode },
  { key: 'rop', head: 'Reorder Point', w: 108, n: true, sort: false, cell: (r) => q0(r.reorderPoint) }, { key: 'roq', head: 'Reorder Qty', w: 98, n: true, sort: false, cell: (r) => q0(r.reorderQty) }, { key: 'sub', head: 'Substitute', w: 104, sort: false, cell: (r) => r.substitute }, { key: 'tag', head: 'Tag Along', w: 104, sort: false, cell: (r) => r.tagAlong }, { key: 'parent', head: 'Parent', w: 104, sort: false, cell: (r) => r.parent },
  { key: 'bin', head: 'Location', w: 104, cell: (r) => r.bin }, { key: 'updated', head: 'Last Update', w: 124, cell: (r) => r.updatedAt && dateTime(r.updatedAt, zone) }, { key: 'weight', head: 'Ship Weight', w: 98, n: true, sort: false, cell: (r) => q0(r.shipWeight) }, { key: 'comm', head: 'Commission', w: 124, sort: false, cell: (r) => commissionText(r.commissionType, r.commission) },
  { key: 'max', head: 'Max. Comm.', w: 92, n: true, sort: false, cell: (r) => m0(r.maxCommission) }, { key: 'tx1', head: 'Tax 1', w: 64, mid: true, sort: false, cell: (r) => (r.taxBp && r.taxNumber !== 2 ? 'Yes' : '') }, { key: 'tx2', head: 'Tax 2', w: 64, mid: true, sort: false, cell: (r) => (r.taxBp && r.taxNumber === 2 ? 'Yes' : '') }]

const withFigures = (d: Answer): Row[] => d.rows.map((r) => ({ ...r, year: d.years.find((y) => y.id === r.id), moved: d.moves.find((m) => m.id === r.id), mark: d.marks.find((m) => m.id === r.id) }))

type Tab = 'browse' | 'detail' | 'sales' | 'pricing' | 'ordering' | 'notes' | 'matrix' | 'kit' | 'special' | 'epc'
type Open = 'new' | 'clone' | 'del' | 'help' | 'stock' | 'reduce' | 'prices' | 'check' | 'import' | null
const TABS: [Tab, string][] = [['browse', 'Browse'], ['detail', 'Detail'], ['sales', 'Sales'], ['pricing', 'Pricing'], ['ordering', 'Ordering'], ['notes', 'Notes'], ['matrix', 'Matrix'], ['kit', 'Kit'], ['special', 'Special'], ['epc', 'EPC']]

export default function Inventory() {
  const { can, store, zone, business, taxInside, today } = useSession()
  const [params] = useSearchParams()
  const may = can('products'), seesCost = can('cost')
  const sheet = useMemo<Sheet<Row>>(() => ({ path: '/inventory', kind: 'items', cols: cols(zone, seesCost, taxInside), sort: 'name', mayFlag: can('products', 'stock', 'purchasing'), name: ['item', 'items'], front: { sku: ['code'] }, extra: { storeId: store || undefined }, shape: withFigures as never,
    by: [['', 'Anything'], ['sku', 'SKU'], ['barcode', 'Barcode'], ['name', 'Descrip'], ['dept', 'Dept'], ['supplier', 'Supplier'], ['epc', 'EPC']], show: [['', 'All items'], ['flagged', 'Only selected'], ['low', 'Only running low'], ['out', 'Only out of stock'], ['high', 'Only high'], ['off', 'Only deleted']] }), [zone, seesCost, store, taxInside]) // eslint-disable-line
  const [tab, setTab] = useState<Tab>(() => (TABS.some(([k]) => k === params.get('tab')) ? (params.get('tab') as Tab) : 'browse'))
  const s = useSheet<Row>(sheet, { q: params.get('q') ?? '', by: params.get('by') ?? '', show: params.get('show') ?? '', open: tab !== 'browse' }, tab === 'browse')
  const [open, setOpen] = useState<Open>(params.get('add') === 'item' && may ? 'new' : params.get('check') ? 'check' : null)
  const rec = useRecord<SavedItem, ItemForm>('/products', s.current?.productId, tab !== 'browse', toForm)
  const [vid, setVid] = useState<string>()
  const [copy, setCopy] = useState<ItemForm>()
  const [labels, setLabels] = useState<LabelItem[] | null>(null)
  const [byFlag, setByFlag] = useState(false)
  const [flagged, setFlagged] = useState<string[]>([])
  const { data: categories } = useApi<Category[]>('/categories')
  const { print, paper } = usePrint()
  const say = useToast()
  const run = useTry()
  const here = s.current, gone = here ? !here.active : s.show === 'off'
  const { data: levels } = useLiveApi<{ low: number; out: number; high: number }>('/inventory/levels' + query({ storeId: store }))
  useEffect(() => { if (!rec.dirty && here) setVid(here.id) }, [here?.id]) // eslint-disable-line
  const go = (i: number) => { if (rec.dirty) say('Save or undo the changes first.', true); else s.setAt(i) }
  const common = commonTools(s, { locked: rec.dirty, onFind: () => { setTab('browse'); setTimeout(() => document.querySelector<HTMLInputElement>('.look-for input')?.focus()) }, onHelp: () => setOpen('help') })
  if (may) common.flags.menu!.push(['Change the prices of the selected items…', () => void run(async () => { const rows = await allRows<Row>('/inventory?show=flagged'); if (!rows.length && !here) throw new Error('Select some items first.'); setFlagged(rows.length ? rows.map((r) => r.id) : [here!.id]); setOpen('prices') })])
  const f = rec.now, v = f?.variants.find((x) => x.id === vid || x.key === vid) ?? f?.variants[0]
  const problem = f ? itemProblem(f) : ''
  const save = async () => {
    if (problem) { say(problem, true); return }
    if (await rec.save((now, before, id) => api('/products/' + id, { method: 'PUT', body: itemBody(now, before) }))) { say('Saved'); s.reload() }
  }
  const putV = (p: Partial<SizeForm>) => rec.put((x) => ({ variants: x.variants.map((y) => (y.key === v?.key ? { ...y, ...p } : y)) }))
  const changed = () => { s.reload(); rec.reload() }
  // Labels and lists are for the flagged items, or for the marked one when nothing is flagged.
  const label = () => run(async () => {
    const rows = await allRows<Row>('/inventory' + query({ show: 'flagged', storeId: store }), 500)
    const list = rows.length ? rows : here ? [here] : []
    if (!list.length) throw new Error('Select the items first. The box at the top selects this page, and “Select all” under the list every page.')
    setByFlag(rows.length > 0)
    setLabels(list.map((r) => ({ id: r.id, name: r.name, label: r.label, sku: r.sku, barcode: r.barcode, price: r.price, epcs: r.epcs, stock: Math.min(500, Math.max(0, Math.floor(r.onHand / 1000))), n: 1 })))
  })
  const list = (kind: 'stock' | 'price' | 'order') => run(async () => {
    const rows = await allRows<Row>(kind === 'order' ? '/inventory' + query({ show: 'low', storeId: store, sort: 'supplier' }) : s.path)
    const value = rows.reduce((n, r) => n + Math.round((Math.max(0, r.onHand) * (r.avgCost ?? 0)) / 1000), 0)
    const base: [string, (r: Row) => ReactNode, boolean?][] = [['SKU', (r) => r.sku], ['Description', (r) => itemName(r)], ['Dept', (r) => r.dept]]
    const name = { stock: 'Inventory', price: 'Price list', order: 'Items to reorder' }[kind]
    print(`${name} ${today}`, <ListSheet title={`${business}: ${name}`} sub={plural(rows.length, 'item')} rows={rows} cols={kind === 'price' ? [...base, ['Regular', (r) => money(r.price), true], ['Level 2', (r) => m0(r.price2), true], ['Level 3', (r) => m0(r.price3), true], ['Level 4', (r) => m0(r.price4), true]]
      : kind === 'order' ? [...base, ['Supplier', (r) => r.supplier], ['In stock', (r) => qty(r.onHand), true], ['Reorder point', (r) => q0(r.reorderPoint), true], ['On order', (r) => q0(r.onOrder), true]] : [...base, ['EPCs', (r) => count(r.epcs), true], ['In stock', (r) => (r.kind === 'standard' ? qty(r.onHand) : ''), true], ...(seesCost ? [['Avg. cost', (r) => m0(r.avgCost), true] as [string, (r: Row) => ReactNode, boolean]] : []), ['Price', (r) => money(r.price), true]]}
      foot={kind === 'stock' && seesCost ? <tr><td colSpan={5}>Value of the stock</td><td className="n" colSpan={2}>{rs(value)}</td></tr> : undefined} />)
  })
  const csv = () => run(async () => {
    const rows = await allRows<Row>(s.path, 50_000, withFigures)
    saveCsv('inventory.csv', ['Description', 'SKU', 'Barcode', 'Dept', 'Size', 'Sold', 'In Stock', 'EPCs', 'First EPC', 'Case Qty', 'Cost', 'Item Type', 'Category', 'Avg Cost', 'Price', 'Level 2', 'Level 3', 'Level 4', 'YTD Total', 'YTD Gross', 'Base Stock', 'On Order', 'Back Orders', 'Supplier', 'Supplier Code', 'Reorder Point', 'Reorder Qty', 'Location'],
      rows.map((r) => [r.name, r.sku, r.barcode, r.dept, r.label, (r.moved?.sold ?? 0) / 1000, r.onHand / 1000, r.epcs, r.epc, r.caseQty / 1000, r.cost === null ? '' : r.cost / 100, typeOf(r), r.subCategory, r.avgCost === null ? '' : r.avgCost / 100, r.price / 100, r.price2 / 100, r.price3 / 100, r.price4 / 100, (r.year?.qty ?? 0) / 1000, (r.year?.gross ?? 0) / 100, r.baseStock / 1000, r.onOrder / 1000, r.customerOrders / 1000, r.supplier, r.supplierCode, r.reorderPoint / 1000, r.reorderQty / 1000, r.bin]))
  })
  const clone = () => run(async () => { setCopy(cloneOf(toForm(await api<SavedItem>('/products/' + here!.productId)))); setOpen('clone') })
  const ctx = f && v && rec.data ? { f, v, saved: rec.data, put: rec.put, putV, may, seesCost, go: setVid, changed, categories } : null
  return (
    <RecordWindow title="INVENTORY" sub={tab !== 'browse' && f && v && `${f.name}${v.label && `, ${v.label}`} (${v.sku})`} tabs={TABS.map(([k, t]) => [k, t, k !== 'browse' && !here])} tab={tab} onTab={setTab} nav={{ at: s.at, total: s.rows.total, go }} tools={[
      CloseTool(tab === 'browse' ? undefined : () => setTab('browse')),
      { text: 'Check stock', icon: <PackageSearch size={19} />, act: () => setOpen('check'), title: 'Scan a SKU, a barcode or an EPC to see how many are left' },
      { text: 'Print', icon: <Printer size={19} />, off: !s.rows.total, menu: [['Barcode labels', () => void label()], ['Inventory list', () => void list('stock')], ['Price list', () => void list('price')], ['Items to reorder', () => void list('order')], ['Save the list as a file (CSV)', () => void csv()]] },
      common.flags, common.find, common.sort, common.split,
      may && { text: 'New', icon: <Plus size={19} />, act: () => setOpen('new'), title: 'New item' }, may && { text: 'Clone', icon: <Copy size={18} />, off: !here || rec.dirty, act: () => void clone(), title: 'A new item that starts as a copy of this one' }, may && { text: 'Import', icon: <FileUp size={19} />, act: () => setOpen('import'), title: 'Enter many items at once from a CSV file, with their pictures' },
      may && { text: gone ? 'Put back' : 'Del', icon: gone ? <RotateCcw size={19} /> : <Trash2 size={19} />, off: (!here && !s.picked) || rec.dirty, act: () => void ticksSaved().then(() => setOpen('del')), title: gone ? 'Put back the selected items' : 'Delete the selected items' },
      common.top, common.bott, common.help]}>
      {tab === 'browse' ? <Browse s={{ ...s, setAt: go }} off={(r) => !r.active} onOpen={() => here && setTab('detail')} empty={s.find.q ? `Nothing matches “${s.find.q}”.` : s.show ? 'Nothing to show here.' : 'No items yet. Press New to add the first one.'}
        top={levels && <div className="row wrap no-print"><span className="label">Stock level</span><div className="seg levels" role="group" aria-label="Stock level">{([['', 'All items', null, ''], ['low', 'Low', levels.low, 'warn'], ['out', 'Out of stock', levels.out, 'bad'], ['high', 'High', levels.high, 'info']] as const).map(([k, text, n, kind]) => <button key={k} type="button" aria-pressed={s.show === k} onClick={() => s.setShow(k)}>{text}{n !== null && <Tag kind={n ? kind : ''}>{count(n)}</Tag>}</button>)}</div></div>}
        foot={here && here.kind === 'standard' && can('stock') && !here.soldByWeight && here.epcs * 1000 < here.onHand ? <span className="row wrap"><span className="short">{plural(Math.floor(here.onHand / 1000) - here.epcs, 'piece')} of {here.name} without an EPC</span><Btn size="small" icon={<Nfc size={15} />} onClick={() => setTab('epc')}>Give EPCs</Btn></span> : undefined} />
        : <div className="record">{rec.error && !f && <Notice kind="bad">{rec.error}</Notice>}
          {!ctx ? !rec.error && <div className="loading" /> : <>
            {ctx.f.variants.length > 1 && tab !== 'matrix' && <label className="row sizes"><span className="label">Size or colour</span><select className="input" value={ctx.v.key} onChange={(e) => setVid(e.target.value)}>{ctx.f.variants.map((x) => <option key={x.key} value={x.key}>{x.label || x.sku}{x.active ? '' : ' (off)'}</option>)}</select></label>}
            {tab === 'detail' && <Detail key={ctx.v.key} {...ctx} onStock={() => setOpen('stock')} onReduce={() => setOpen('reduce')} onEpc={() => setTab('epc')} />}{tab === 'sales' && <SalesTab {...ctx} />}{tab === 'pricing' && <Pricing {...ctx} />}{tab === 'ordering' && <Ordering {...ctx} />}{tab === 'notes' && <NotesTab {...ctx} />}{tab === 'matrix' && <Matrix {...ctx} />}
            {tab === 'kit' && (ctx.f.kind === 'bundle' ? <KitBox f={ctx.f} put={ctx.put} off={!may} /> : <Empty>This item is not a kit. To sell several items as one, press New and choose the item type KIT.</Empty>)}{tab === 'special' && <Special {...ctx} />}{tab === 'epc' && <Epcs {...ctx} />}</>}
          <SaveBar dirty={rec.dirty} busy={rec.busy} error={f ? rec.error : ''} onSave={() => void save()} onUndo={rec.undo} /></div>}

      {(open === 'new' || (open === 'clone' && copy)) && <NewItem first={open === 'clone' ? copy : undefined} onClose={() => { setOpen(null); s.reload() }} onSaved={(name) => { setTab('browse'); s.setShow(''); s.look({ q: name, by: 'name' }) }} />}
      {open === 'del' && <DeleteRows here={here} gone={gone} path={tab === 'browse' ? '/inventory?sort=name' : null} to="/inventory/active" what={['item', 'items']} name={itemName} cells={(r) => [r.sku, r.kind === 'standard' ? `${qty(r.onHand)} in stock` : '']}
        left={async (rows) => (await api<{ variantId: string; store: string; onHand: number }[]>('/inventory/left', { body: { ids: rows.map((r) => r.id) } })).map((l) => `${itemName(rows.find((r) => r.id === l.variantId)!)}: ${qty(l.onHand)} in ${l.store}`)}
        about={(gone, one) => (gone ? `${one ? 'It' : 'They'} can be sold again. The stock was taken out when ${one ? 'it was' : 'they were'} deleted, so add it again.` : `${one ? 'It leaves' : 'They leave'} the lists and the tills. What was sold stays on record. To bring ${one ? 'it' : 'them'} back, press Select, then “Show only deleted”, or upload a list with ${one ? 'it' : 'them'} in it.`)}
        onClose={() => setOpen(null)} onDone={() => { setTab('browse'); s.unmark(); changed() }} />}
      {open === 'reduce' && ctx && <ReduceStock c={ctx} onClose={() => setOpen(null)} />}
      {open === 'stock' && ctx && <AddStock first={{ id: ctx.v.id!, name: ctx.f.name, label: ctx.v.label, sku: ctx.v.sku, barcode: ctx.v.barcode, price: ctx.v.price ?? 0, cost: ctx.v.cost, unit: ctx.f.unit, onHand: here?.id === ctx.v.id ? here!.onHand : 0, trackExpiry: ctx.f.trackExpiry, trackRfid: ctx.f.trackRfid, serialized: ctx.f.serialized, soldByWeight: ctx.f.soldByWeight, reorderQty: 0 }} onClose={() => { setOpen(null); changed() }} />}
      {open === 'check' && <CheckStock onClose={() => setOpen(null)} />}
      {open === 'import' && <ImportItems onClose={() => setOpen(null)} onDone={() => { s.reload(); setTab('browse') }} />}
      {open === 'prices' && <PriceDialog ids={flagged} onClose={() => setOpen(null)} onDone={changed} />}
      {labels && <LabelDialog items={labels} flagged={byFlag} onClose={() => setLabels(null)} />}
      {open === 'help' && <HelpBox title="Inventory" onClose={() => setOpen(null)}>
        <p>Every item has three codes. The <b>SKU</b> is the shop's own code for it, the <b>barcode</b> is what the scanner reads, and each single piece has its own <b>EPC</b> for the RFID reader.</p><p><b>Check stock</b>: scan or type any of the three, and see how many were added, sold and are left.</p>
        <p><b>Browse</b> lists every item. Click a heading to sort by it. Type in <b>Look For</b> and choose with <b>Find By</b> what to look in: SKU, barcode, description, dept, supplier or EPC. Enter or a double-click opens the item. The <b>Level</b> column says when an item is low, critical, out of stock or high, and OK when there is enough. The buttons above the list show only those. An admin sets those limits in Admin, Settings.</p><p><b>Select</b>: yellow rows are selected. {SELECTING} Del, the barcode labels in the Print menu, and the price change in the Select menu work on all selected items together.</p>
        <p><b>New</b> opens New Item Entry. <b>Clone</b> starts a new item as a copy of this one. <b>Import</b> enters a whole list from Excel, with the pictures. <b>Del</b> takes an item off the lists, but nothing that was sold is lost.</p><p>The <b>EPC</b> tab lists every single piece with its own EPC for the RFID reader.</p><p>Keys: arrows and Page Up/Down move, Enter opens, F2 goes to Look For.</p></HelpBox>}
      {paper}
    </RecordWindow>
  )
}

type Ctx = { f: ItemForm; v: SizeForm; saved: SavedItem; put: (p: Partial<ItemForm>) => void; putV: (p: Partial<SizeForm>) => void; may: boolean; seesCost: boolean; go: (key: string) => void; changed: () => void; categories?: Category[] }
/** Of the store that is shown at the top, like the list. */
const useFiguresOf = (saved: SavedItem) => { const { store } = useSession(); return useLiveApi<Figures[]>(`/products/${saved.id}/figures` + query({ storeId: store })) }
const useFigures = (c: Ctx) => { const { data, error } = useFiguresOf(c.saved); return { figures: data?.find((x) => x.id === c.v.id), error } }
/** Whose stock the big number is, and what the other stores have. Nothing for a shop with one store. */
export function stockWhere(stores: { id: string; name: string; onHand: number }[], shown: string): { label: string; note: string } {
  const here = stores.find((s) => s.id === shown)
  if (stores.length < 2) return { label: 'In Stock', note: '' }
  if (here) return { label: `In Stock at ${here.name}`, note: `${qty(stores.reduce((n, s) => n + s.onHand, 0))} in all stores` }
  return { label: 'In Stock in all stores', note: stores.map((s) => `${s.name}: ${qty(s.onHand)}`).join('; ') }
}
function InStock({ x }: { x?: Figures }) {
  const { store } = useSession()
  const { label, note } = stockWhere(x?.stores ?? [], store)
  return <div><div className="label">{label}</div><div className="num figure"><span className={x && x.onHand <= 0 ? 'short' : ''}>{x ? qty(x.onHand) : '…'}</span></div>{note && <div className="sub">{note}</div>}</div>
}
const Figure = ({ label, children }: { label: string; children: ReactNode }) => <div><div className="label">{label}</div><div className="num figure">{children}</div></div>

/** Pieces that leave without a sale: broken, expired, lost. The reason stays on record with the name of who did it. */
function ReduceStock({ c, onClose }: { c: Ctx; onClose: () => void }) {
  const { figures } = useFigures(c)
  const [storeId, setStoreId] = useOneStore()
  const [n, setN] = useState<number | null>(null)
  const [reason, setReason] = useState('Damaged')
  const say = useToast()
  const there = figures?.stores.find((s) => s.id === storeId)?.onHand ?? 0, left = there - (n ?? 0)
  const gone = useLeaving(storeId, c.v.id!, left < 0 ? 0 : n ?? 0, there)
  return (
    <FormModal title="Reduce stock" action="Reduce stock" width={560} onClose={onClose} disabled={!figures || !n || left < 0 || !reason.trim() || !gone.ready} save={async () => { const r = await api<{ free: number }>('/stock/adjust', { body: { storeId, variantId: c.v.id, qty: -n!, reason, epcs: gone.epcs } }); say(`${qty(n!)} taken out. ${qty(left)} left.${leftText(r.free)}`); c.changed() }}>
      <p><b>{c.f.name}{c.v.label && `, ${c.v.label}`}</b></p>
      <StoreField value={storeId} onChange={setStoreId} />
      <Field label={`How many to take out (${c.f.unit})`} help={!figures ? '' : left < 0 ? undefined : `${qty(there)} in stock${n ? `, ${qty(left)} after this` : ''}.`}><QtyBox autoFocus data-first value={n} onChange={setN} /></Field>
      {left < 0 && <Notice kind="bad">There are only {qty(there)} in this store.</Notice>}
      {gone.box}
      <Field label="Reason" help="Kept on record with your name."><input list="reduce-reasons" maxLength={200} value={reason} onChange={(e) => setReason(e.target.value)} /></Field><datalist id="reduce-reasons">{['Damaged', 'Expired', 'Lost or stolen', 'Used in the shop', 'Entered wrongly before'].map((r) => <option key={r} value={r} />)}</datalist>
    </FormModal>
  )
}

function Detail({ f, v, saved, put, putV, may, seesCost, categories, onStock, onReduce, onEpc, ...rest }: Ctx & { onStock: () => void; onReduce: () => void; onEpc: () => void }) {
  const { can } = useSession()
  const { data: rates } = useApi<Rate[]>('/tax-rates')
  const { data: kinds } = useApi<string[]>('/sub-categories')
  const { data: suppliers } = useApi<{ id: string; name: string; active: boolean }[]>(can('purchasing', 'money', 'products') ? '/suppliers' : null)
  const { figures } = useFigures({ f, v, saved, put, putV, may, seesCost, categories, ...rest })
  const own = saved.variants.find((x) => x.id === v.id), goods = f.kind === 'standard', margin = marginOf(v.price, v.cost || null, useTaxInside(f.taxRateId))
  const line = (text: string, box: ReactNode) => <label className="line"><span>{text}</span>{box}</label>
  return (
    <fieldset className="bare item-detail" disabled={!may}>
      <div className="stack tight">
        {line('Description', <input className="input" maxLength={120} value={f.name} onChange={(e) => put({ name: e.target.value })} />)}
        {line('SKU', <input className="input mono" maxLength={40} value={v.sku} onChange={(e) => putV({ sku: e.target.value.toUpperCase() })} />)}
        {line('Barcode', <input className="input mono" maxLength={60} placeholder="None. The SKU is printed as the barcode." value={v.barcode} onChange={(e) => putV({ barcode: e.target.value.trim() })} />)}
        {goods && <div className="line"><span>EPC</span><div className="epc-line">{own && !figures ? '…' : figures?.epc ? <><span className="mono">{figures.epc}</span>{figures.epcs > 1 && <span className="muted small">and {count(figures.epcs - 1)} more</span>}</> : <span className="muted">{f.soldByWeight ? 'Sold by weight, so there are no single pieces to give an EPC.' : 'No piece in stock has one yet.'}</span>}{!f.soldByWeight && <a role="button" tabIndex={0} className="btn small" onClick={onEpc} onKeyDown={(e) => e.key === 'Enter' && onEpc()}><Nfc size={15} />{figures?.epcs ? 'Show all' : 'Give EPCs'}</a>}</div></div>}
        {line('Size', <input className="input" maxLength={60} value={v.label} onChange={(e) => putV({ label: e.target.value })} />)}
        {line('Item Type', <input className="input" disabled value={typeOf({ ...f, sizes: f.variants.length })} />)}
        {line('Department', <CategorySelect value={f.categoryId} onChange={(categoryId) => put({ categoryId })} categories={categories} />)}
        {line('Category', <><input className="input" list="item-kinds" maxLength={60} value={f.subCategory} onChange={(e) => put({ subCategory: e.target.value })} /><datalist id="item-kinds">{kinds?.map((k) => <option key={k} value={k} />)}</datalist></>)}
        {f.kind !== 'bundle' && line('Supplier', <select className="input" value={f.suppliers[0]?.supplierId ?? ''} onChange={(e) => { const x = suppliers?.find((y) => y.id === e.target.value); put({ suppliers: [...(x ? [f.suppliers.find((y) => y.supplierId === x.id) ?? { supplierId: x.id, name: x.name, code: '', cost: null }] : []), ...f.suppliers.slice(x ? 0 : 1).filter((y) => y.supplierId !== x?.id)] }) }}><option value="">None</option>{(suppliers ?? f.suppliers.map((y) => ({ id: y.supplierId, name: y.name, active: true }))).filter((x) => x.active || x.id === f.suppliers[0]?.supplierId).map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}</select>)}
        {line('Taxable', <select className="input" value={f.taxRateId} onChange={(e) => put({ taxRateId: e.target.value })}>{rates?.filter((t) => t.active || t.id === f.taxRateId).map((t) => <option key={t.id} value={t.id}>{rateName(t)}</option>)}</select>)}
        {f.kind !== 'bundle' && line('Unit', <input className="input" maxLength={12} value={f.unit} onChange={(e) => put({ unit: e.target.value })} />)}
        {goods && line('Location', <input className="input" maxLength={40} placeholder="Shelf or bin" value={v.bin} onChange={(e) => putV({ bin: e.target.value })} />)}
      </div>
      <div className="stack">
        <div className="figures two">{goods && <InStock x={figures} />}<Figure label="Regular Price">{v.price === null ? '…' : rs(v.price)}</Figure></div>
        {goods && can('stock') && v.id && <div className="row wrap"><a role="button" tabIndex={0} className="btn" onClick={onStock} onKeyDown={(e) => e.key === 'Enter' && onStock()}><PackagePlus size={18} />Add stock</a><a role="button" tabIndex={0} className="btn" onClick={onReduce} onKeyDown={(e) => e.key === 'Enter' && onReduce()}><PackageMinus size={18} />Reduce stock</a></div>}
        <div className="grid2 tight"><Field label="Regular Price"><MoneyBox value={v.price} onChange={(price) => putV({ price })} /></Field>{seesCost && f.kind !== 'bundle' && <Field label="Cost Each"><MoneyBox value={v.cost} onChange={(cost) => putV({ cost })} /></Field>}{seesCost && <Field label="Gross Margin"><input disabled className={margin !== null && margin < 0 ? 'short' : ''} value={margin === null ? '' : percent(margin)} /></Field>}{seesCost && goods && <Field label="Average Cost"><input disabled value={figures?.avgCost ? money(figures.avgCost) : ''} /></Field>}</div>
        <Group title="Photo"><PhotoBox thumb value={f.picture} what={f.name} onChange={may ? (picture) => put({ picture }) : undefined} /></Group>
        <div className="label-preview"><Barcode value={v.barcode || v.sku} height={44} /><span className="mono">{v.barcode || v.sku}</span></div>
        <div className="stack tight">{goods && <><Check checked={f.trackRfid || f.serialized} disabled={f.soldByWeight || f.serialized} onChange={(trackRfid) => put({ trackRfid })}>Each piece has an EPC (RFID)</Check><Check checked={f.serialized} disabled={f.soldByWeight} onChange={(serialized) => put({ serialized })}>Each piece has a serial number</Check><Check checked={f.trackExpiry} onChange={(trackExpiry) => put({ trackExpiry })}>Has an expiry date</Check>
          <Check checked={f.soldByWeight} onChange={(soldByWeight) => put({ soldByWeight, ...(soldByWeight ? { trackRfid: false, serialized: false } : {}) })}>Sold by weight or length</Check></>}<Check checked={v.active} onChange={(active) => { putV({ active }); if (active) put({ active }) }}>On sale</Check></div>
      </div>
    </fieldset>
  )
}

const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December']
function SalesTab(c: Ctx) {
  const { zone, can, store } = useSession()
  const { figures: x, error } = useFigures(c)
  const { data: moves, loading } = useLiveApi<{ id: string; at: string; kind: string; qty: number; note: string; by: string | null; receipt: string | null }[]>(can('stock') && c.v.id ? '/stock/moves' + query({ variantId: c.v.id, storeId: store }) : null)
  if (error) return <Notice kind="bad">{error}</Notice>
  if (!x) return <div className="loading" />
  return (
    <div className="stack wide">
      <div className="figures"><Figure label={`Sold in ${x.year}`}>{qty(x.yearQty)}</Figure><Figure label={`Gross in ${x.year}`}>{rs(x.yearGross)}</Figure><Figure label={`Sold in ${x.year - 1}`}>{qty(x.lastYearQty)}</Figure><Figure label={`Gross in ${x.year - 1}`}>{rs(x.lastYearGross)}</Figure><Figure label="Last sold">{x.lastSold ? dateTime(x.lastSold, zone) : 'Never'}</Figure></div>
      <div className="pair-cols"><section className="card"><Table all rows={x.months} rowKey={(m) => String(m.month)} empty="" cols={[{ head: 'Month', cell: (m) => MONTHS[m.month - 1] }, { head: 'Volume', n: true, cell: (m) => q0(m.qty) }, { head: 'Gross', n: true, cell: (m) => m0(m.gross) }]} foot={<tr><td>{x.year}</td><td className="n">{qty(x.yearQty)}</td><td className="n">{money(x.yearGross)}</td></tr>} /></section>
        {can('stock') && <section className="card"><header><h2>In and out of stock</h2></header><div style={{ marginTop: 8 }}><Table what={['change', 'changes']} rows={moves} loading={loading} rowKey={(m) => m.id} empty="Nothing yet." cols={[{ head: 'When', cell: (m) => dateTime(m.at, zone) }, { head: 'What', cell: (m) => <>{moveName[m.kind] ?? m.kind}<div className="sub">{m.receipt ?? m.note}</div></> }, { head: 'Quantity', n: true, cell: (m) => (m.qty > 0 ? '+' : '') + qty(m.qty) }]} /></div></section>}</div>
    </div>
  )
}

function Pricing({ f, v, saved, putV, may, seesCost }: Ctx) {
  const { zone } = useSession()
  const cost = seesCost && v.cost ? v.cost : null, taxBp = useTaxInside(f.taxRateId)
  const [margins, setMargins] = useState<(number | null)[]>([null, null, null, null])
  const price = (i: number) => (i === 0 ? v.price : v.prices[i - 1] || null)
  const set = (i: number, n: number | null) => (i === 0 ? putV({ price: n }) : putV({ prices: v.prices.map((p, k) => (k === i - 1 ? n ?? 0 : p)) as SizeForm['prices'] }))
  const history = saved.prices.filter((p) => p.variantId === v.id)
  return (
    <fieldset className="bare stack wide" disabled={!may}>
      <section className="card"><div className="table-wrap"><table className="list"><thead><tr><th>Price level</th><th className="n">Price</th>{cost !== null && <><th className="n">Margin</th><th>Set by margin (%)</th></>}<th>Price break</th></tr></thead><tbody>{LEVELS.map(([n, text], i) => { const p = price(i), m = marginOf(p, cost, taxBp); return <tr key={n}>
        <td><b>{text}</b></td><td className="n"><MoneyBox aria-label={`${text} price`} placeholder={i ? 'Same as regular' : ''} value={p} onChange={(x) => set(i, x)} style={{ width: 150 }} /></td>
        {cost !== null && <><td className={'n' + (m !== null && m < 0 ? ' short' : '')}>{m === null ? '' : percent(m)}</td><td><span className="row"><PercentBox aria-label={`Margin for ${text}`} value={margins[i]} onChange={(x) => setMargins(margins.map((y, k) => (k === i ? x : y)))} style={{ width: 80 }} /><Btn size="small" disabled={margins[i] === null || taxBp === null} onClick={() => set(i, priceFor(cost, margins[i]!, taxBp!))}>Set</Btn></span></td></>}
        <td>{i === 0 ? <span className="muted small">For any quantity</span> : <span className="row"><span className="small">From</span><QtyBox aria-label={`Quantity that earns ${text}`} placeholder="Never" value={v.breaks[i - 1] || null} onChange={(x) => putV({ breaks: v.breaks.map((b, k) => (k === i - 1 ? x ?? 0 : b)) as SizeForm['breaks'] })} style={{ width: 90 }} /><span className="small">{f.unit}</span></span>}</td></tr> })}</tbody></table></div></section>
      <p className="muted small">A client with a price level gets that price. With a price break, anyone who buys that many gets it.</p>
      {cost !== null && !!taxBp && <p className="muted small">These prices already have {percent(taxBp)} tax in them. The margin is what you keep after the tax and the cost.</p>}
      <div className="grid2" style={{ gap: 18 }}>
        <Group title="Sale price"><Field label="Price during the sale" help="Leave it empty when there is no sale."><MoneyBox value={v.salePrice || null} onChange={(n) => putV({ salePrice: n ?? 0 })} /></Field><div className="grid2 tight"><Field label="First day"><input type="date" disabled={!v.salePrice} value={v.saleFrom} onChange={(e) => putV({ saleFrom: e.target.value })} /></Field><Field label="Last day"><input type="date" disabled={!v.salePrice} min={v.saleFrom} value={v.saleTo} onChange={(e) => putV({ saleTo: e.target.value })} /></Field></div></Group>
        <Group title="Bonus pricing"><div className="row wrap"><span>Buy</span><IntBox aria-label="How many to buy" placeholder="0" value={v.bonusBuy || null} onChange={(n) => putV({ bonusBuy: n ?? 0, bonusGet: n ? v.bonusGet || 1 : 0 })} style={{ width: 76 }} /><span>and get</span><IntBox aria-label="How many are free" placeholder="0" disabled={!v.bonusBuy} value={v.bonusGet || null} onChange={(n) => putV({ bonusGet: n ?? 0 })} style={{ width: 76 }} /><span>free.</span></div><p className="muted small">The till does this by itself. Offers for whole departments are under Offers.</p></Group>
      </div>
      {history.length > 0 && <section className="card"><header><h2>Price history</h2></header><div style={{ marginTop: 8 }}><Table what={['price', 'prices']} rows={history} rowKey={(p) => p.at + p.level} empty="" cols={[{ head: 'When', cell: (p) => dateTime(p.at, zone) }, { head: 'Level', cell: (p) => LEVELS.find(([n]) => n === p.level)?.[1] ?? 'Regular' }, { head: 'By', cell: (p) => p.by ?? 'Set-up' }, { head: 'Price', n: true, cell: (p) => money(p.price) }]} /></div></section>}
    </fieldset>
  )
}

function Ordering(c: Ctx) {
  const { f, v, put, putV, may, seesCost } = c
  const { zone, can } = useSession()
  const { figures: x } = useFigures(c)
  const { data: suppliers } = useApi<{ id: string; name: string; active: boolean }[]>(can('purchasing', 'money', 'products') ? '/suppliers' : null)
  if (f.kind !== 'standard') return <Empty>This item has no stock of its own, so there is nothing to order.</Empty>
  const others = suppliers?.filter((s) => s.active && !f.suppliers.some((y) => y.supplierId === s.id)) ?? []
  const change = (id: string, p: Partial<ItemForm['suppliers'][number]>) => put({ suppliers: f.suppliers.map((s) => (s.supplierId === id ? { ...s, ...p } : s)) })
  const box = (label: string, value: number, set: (n: number) => void, help?: string) => <Field label={label} help={help}><QtyBox placeholder="0" value={value || null} onChange={(n) => set(n ?? 0)} /></Field>
  return (
    <div className="stack wide">
      <div className="figures"><InStock x={x} /><Figure label="On Order">{x ? qty(x.onOrder) : '…'}</Figure><Figure label="Ordered on">{x?.orderedOn ? day(x.orderedOn.slice(0, 10)) : '—'}</Figure><Figure label="Back Orders">{x ? qty(x.customerOrders) : '…'}</Figure><Figure label="Last Shipment">{x?.lastShipment ? day(x.lastShipment.slice(0, 10)) : '—'}</Figure><Figure label="Qty Received">{x?.lastReceived ? qty(x.lastReceived) : '—'}</Figure></div>
      {x?.lastSupplier && <p className="muted small">The last shipment, {dateTime(x.lastShipment!, zone)}, came from {x.lastSupplier}.</p>}
      <fieldset className="bare stack wide" disabled={!may}>
        <div className="grid3">{box('Reorder Point', v.reorderPoint, (reorderPoint) => putV({ reorderPoint }), 'Order again when this many are left.')}{box('Reorder Qty', v.reorderQty, (reorderQty) => putV({ reorderQty }), 'How many to order each time.')}{box('Base Stock', v.baseStock, (baseStock) => putV({ baseStock }), 'How many there should be when full.')}{box('Case Qty', v.caseQty, (caseQty) => putV({ caseQty }), 'How many come in one case.')}</div>
        <Group title="Suppliers">
          {f.suppliers.length === 0 && <p className="muted">No supplier yet.</p>}
          {f.suppliers.length > 0 && <div className="table-wrap"><table className="list"><thead><tr><th /><th>Supplier</th><th>Their code</th>{seesCost && <th className="n">Their price</th>}<th /></tr></thead><tbody>{f.suppliers.map((s, i) => <tr key={s.supplierId}><td className="num">{i + 1}</td><td><b>{s.name}</b>{i === 0 && <div className="sub">Orders go to this one</div>}</td><td><input className="input" aria-label={`Their code at ${s.name}`} maxLength={40} value={s.code} onChange={(e) => change(s.supplierId, { code: e.target.value })} /></td>{seesCost && <td className="n"><MoneyBox aria-label={`Price of ${s.name}`} value={s.cost || null} onChange={(cost) => change(s.supplierId, { cost })} style={{ width: 110 }} /></td>}
            <td className="n"><Btn size="small" look="quiet" square disabled={i === 0} aria-label={`Move ${s.name} up`} icon={<ChevronUp size={17} />} onClick={() => { const l = [...f.suppliers]; [l[i - 1], l[i]] = [l[i], l[i - 1]]; put({ suppliers: l }) }} /><Btn size="small" look="quiet" square aria-label={`Remove ${s.name}`} icon={<Trash2 size={16} />} onClick={() => put({ suppliers: f.suppliers.filter((y) => y !== s) })} /></td></tr>)}</tbody></table></div>}
          {may && others.length > 0 && f.suppliers.length < 20 && <select className="input" style={{ maxWidth: 320 }} aria-label="Add a supplier" value="" onChange={(e) => { const s = others.find((y) => y.id === e.target.value); if (s) put({ suppliers: [...f.suppliers, { supplierId: s.id, name: s.name, code: '', cost: null }] }) }}><option value="">Add a supplier…</option>{others.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}</select>}
        </Group>
      </fieldset>
    </div>
  )
}

function NotesTab({ f, put, may }: Ctx) {
  return (
    <fieldset className="bare stack wide" disabled={!may}>
      <Field label="Notes" help="The cashier sees them with the Notes key in Find Item."><textarea className="input" rows={8} maxLength={2000} value={f.notes} onChange={(e) => put({ notes: e.target.value })} /></Field>
      <div className="grid2"><Field label="Sales message" help="Shown to the cashier when the item is sold."><textarea className="input" rows={3} maxLength={300} placeholder="Ask if they need batteries" value={f.saleMessage} onChange={(e) => put({ saleMessage: e.target.value })} /></Field>
        <Field label="Invoice message" help="Printed on the receipt."><textarea className="input" rows={3} maxLength={300} placeholder="1 year warranty" value={f.receiptMessage} onChange={(e) => put({ receiptMessage: e.target.value })} /></Field></div>
    </fieldset>
  )
}

function Matrix({ f, v, saved, put, may, seesCost, go }: Ctx) {
  const change = (key: string, p: Partial<SizeForm>) => put({ variants: f.variants.map((x) => (x.key === key ? { ...x, ...p } : x)) })
  const { data } = useFiguresOf(saved)
  const goods = f.kind === 'standard'
  if (f.kind === 'bundle') return <Empty>A kit has one price and no sizes.</Empty>
  return (
    <div className="stack">
      <p className="muted">Every size and colour of {f.name}. Each has its own SKU, price and stock. Press Open for the other tabs of one size.</p>
      <section className="card"><div className="table-wrap"><table className="list"><thead><tr><th>Size or colour</th><th>SKU</th><th>Barcode</th><th>EPC</th><th className="n">Price</th>{seesCost && <th className="n">Cost</th>}{goods && <th className="n">In stock</th>}<th /></tr></thead>
        <tbody>{f.variants.map((x) => { const own = data?.find((y) => y.id === x.id); return <tr key={x.key} className={x.active ? '' : 'off'} aria-selected={x.key === v.key}>
          <td><input className="input" disabled={!may} aria-label="Size or colour" placeholder={f.variants.length === 1 ? 'Only one' : ''} value={x.label} onChange={(e) => change(x.key, { label: e.target.value })} style={{ minWidth: 120 }} /></td><td><input className="input mono" disabled={!may} aria-label="SKU" placeholder="Automatic" value={x.sku} onChange={(e) => change(x.key, { sku: e.target.value.toUpperCase() })} style={{ minWidth: 110 }} /></td><td><input className="input mono" disabled={!may} aria-label="Barcode" value={x.barcode} onChange={(e) => change(x.key, { barcode: e.target.value.trim() })} style={{ minWidth: 130 }} /></td>
          <td className="small mono">{own?.epc}{own && own.epcs > 1 && <div className="sub">and {count(own.epcs - 1)} more</div>}</td><td className="n"><MoneyBox disabled={!may} aria-label="Price" value={x.price} onChange={(price) => change(x.key, { price })} style={{ width: 98 }} /></td>{seesCost && <td className="n"><MoneyBox disabled={!may} aria-label="Cost" value={x.cost} onChange={(cost) => change(x.key, { cost })} style={{ width: 98 }} /></td>}
          {goods && <td className="n">{x.id ? own ? qty(own.onHand) : '…' : 'New'}</td>}<td className="n">{x.id ? <><Btn size="small" onClick={() => go(x.key)} disabled={x.key === v.key}>Open</Btn>{may && f.variants.length > 1 && <Btn size="small" look="quiet" onClick={() => change(x.key, { active: !x.active })}>{x.active ? 'Switch off' : 'Switch on'}</Btn>}</> : <Btn size="small" look="quiet" square aria-label="Remove this line" icon={<Trash2 size={16} />} onClick={() => put({ variants: f.variants.filter((y) => y !== x) })} />}</td></tr> })}</tbody></table></div></section>
      {may && <div><Btn icon={<Plus size={17} />} onClick={() => put({ variants: [...f.variants, newSize({ price: v.price, cost: v.cost, reorderPoint: v.reorderPoint, reorderQty: v.reorderQty, bin: v.bin, prices: v.prices, breaks: v.breaks })] })}>Add a size or colour</Btn></div>}
    </div>
  )
}

/** Another item that this one points to. */
function LinkBox({ label, help, value, off, onChange }: { label: string; help: string; value: Linked; off: boolean; onChange: (x: Linked) => void }) {
  return <div className="field"><span>{label}</span>{value ? <div className="row chosen"><b className="grow clip">{value.name}</b>{!off && <Btn size="small" look="quiet" square aria-label={`Remove ${label.toLowerCase()}`} icon={<Trash2 size={16} />} onClick={() => onChange(null)} />}</div> : off ? <span className="muted">None</span> : <ItemPicker placeholder="Find an item" onPick={(i) => onChange({ id: i.id, name: itemName(i) })} />}<small>{help}</small></div>
}

function Special({ f, v, put, putV, may }: Ctx) {
  const goods = f.kind === 'standard'
  return (
    <div className="stack wide">
      {goods && <div className="grid2" style={{ gap: 18 }}>
        <LinkBox off={!may} label="Substitute" help="The till offers it when this item is out of stock." value={v.substitute} onChange={(substitute) => putV({ substitute })} /><LinkBox off={!may} label="Tag along" help="The till offers it together with this item, such as batteries with a torch." value={v.tagAlong} onChange={(tagAlong) => putV({ tagAlong })} />
        <LinkBox off={!may} label="Parent (the case it comes from)" help="When the last piece is sold, one case is opened by itself. The case is an item of its own, and its Case Qty says how many are inside." value={v.case} onChange={(x) => putV({ case: x })} /></div>}
      <fieldset className="bare grid2" style={{ gap: 18 }} disabled={!may}>
        <Group title="Commission"><Field label="How it is worked out"><select value={v.commissionType} onChange={(e) => putV({ commissionType: e.target.value, commission: 0, maxCommission: 0 })}><option value="">No commission</option><option value="fixed">An amount for each one sold</option><option value="price">Percent of the price</option><option value="profit">Percent of the profit</option></select></Field>
          {v.commissionType && <div className="grid2 tight">{v.commissionType === 'fixed' ? <Field label="Amount"><MoneyBox value={v.commission || null} onChange={(n) => putV({ commission: n ?? 0 })} /></Field> : <><Field label="Percent"><PercentBox value={v.commission || null} onChange={(n) => putV({ commission: n ?? 0 })} /></Field><Field label="At most" help="0 means no limit."><MoneyBox value={v.maxCommission} onChange={(n) => putV({ maxCommission: n ?? 0 })} /></Field></>}</div>}<p className="muted small">The commission of each cashier is in Reports, Sales by staff.</p></Group>
        <div className="stack">{goods && <Field label="Shipping weight (kg)"><QtyBox placeholder="0" value={v.shipWeight || null} onChange={(n) => putV({ shipWeight: n ?? 0 })} /></Field>}
          {f.kind === 'service' && <Field label="Kind of service"><select value={f.serviceType} onChange={(e) => put({ serviceType: e.target.value })}>{[['service', 'Service'], ['non-stock', 'Non-stock item'], ['shipping', 'Shipping'], ['rental', 'Rental'], ['admission', 'Admission']].map(([k, t]) => <option key={k} value={k}>{t}</option>)}</select></Field>}</div>
      </fieldset>
    </div>
  )
}

type Piece = { epc: string; serial: string; status: string; flag: number | null; expires: string | null; storeId: string; made: boolean; lastSeenAt: string | null; receipt: string | null }
/** Every piece of the item. This is what Retail Plus did not have. */
function Epcs({ f, v, changed }: Ctx) {
  const { store, stores, zone, can } = useSession()
  const run = useTry()
  const [page, setPage] = useState(0)
  const [given, setGiven] = useState<string[] | null>(null)
  const may = can('stock', 'rfid'), no = f.kind !== 'standard' ? 'This item has no stock, so there are no pieces to give an EPC.' : f.soldByWeight ? 'Sold by weight, so there are no single pieces to give an EPC.' : !may ? 'Your role does not show the EPC list.' : ''
  const { data, loading, error, reload } = useLiveApi<{ total: number; rows: Piece[] }>(!no && v.id ? '/rfid/tags' + query({ variantId: v.id, storeId: store, page, size: PAGE }) : null)
  const { data: levels, reload: again } = useLiveApi<{ rows: { id: string; storeId: string; store: string; onHand: number; epcs: number }[] }>(!no && can('stock') ? '/stock' + query({ q: v.sku, by: 'code', storeId: store }) : null)
  if (no) return <Empty icon={<Nfc size={34} strokeWidth={1.5} />}>{no}</Empty>
  const mine = levels?.rows.filter((l) => l.id === v.id) ?? []
  const give = (storeId: string) => run(async () => { const r = await api<{ epcs: string[] }>('/rfid/give', { body: { variantId: v.id, storeId } }); setGiven(r.epcs); reload(); again(); changed() })
  return (
    <div className="stack">
      {mine.map((l) => { const without = Math.floor(l.onHand / 1000) - l.epcs; return <div key={l.storeId} className="card pad row wrap"><span className="grow"><b>{l.store}</b>: {qty(l.onHand)} in stock, {plural(l.epcs, 'EPC')}</span>{without > 0 ? <><span className="short">{plural(without, 'piece')} without an EPC</span><Btn look="primary" icon={<Nfc size={17} />} onClick={() => give(l.storeId)}>Give {without === 1 ? 'it an EPC' : `${count(without)} EPCs`}</Btn></> : without < 0 ? <span className="short">{plural(-without, 'EPC')} more than there are pieces</span> : l.epcs > 0 && <Tag kind="good">Every piece has an EPC</Tag>}</div> })}
      <section className="card"><Table rows={data?.rows} loading={loading} error={error} rowKey={(t) => t.epc} empty="No EPCs yet." cols={[{ head: 'No.', n: true, width: 60, cell: (t) => count(page * PAGE + (data?.rows.indexOf(t) ?? 0) + 1) }, { head: 'EPC', cell: (t) => <span className="mono">{t.epc}</span> }, ...(f.serialized ? [{ head: 'Serial number', cell: (t: Piece) => t.serial }] : []), ...(stores.length > 1 && !store ? [{ head: 'Store', cell: (t: Piece) => stores.find((x) => x.id === t.storeId)?.name }] : []),
        { head: 'Expires', cell: (t) => t.expires && day(t.expires) }, { head: 'Last read by a reader', cell: (t) => (t.lastSeenAt ? dateTime(t.lastSeenAt, zone) : t.made ? <span className="muted">Not yet. Write it onto a tag.</span> : '') }, { head: 'Flag', cell: (t) => <>{flagTag(t.flag) || statusTag(t.status)} {t.receipt}</> }]} />
        {data && <Pager page={page} total={data.total} what={['EPC', 'EPCs']} onPage={setPage} />}</section>
      <div className="row wrap"><a className="btn" href={'/api/rfid/tags.csv' + query({ variantId: v.id, storeId: store })} download>Download the list</a><span className="muted small">For a label printer or the app that writes tags.</span></div>
      {given && <PiecesDone title="EPCs given" text={`${f.name}: ${plural(given.length, 'piece')} in stock got ${given.length === 1 ? 'its' : 'their'} own EPC.`} epcs={given} onClose={() => setGiven(null)} />}
    </div>
  )
}
