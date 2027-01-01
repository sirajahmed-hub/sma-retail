import { useMemo, useState } from 'react'
import { ArrowDownToLine, ArrowUpToLine, CircleHelp, Nfc, PackageCheck, Plus, Printer, Send, Trash2 } from 'lucide-react'
import { api, query, useApi } from '../lib/api'
import { addDays, count, dateTime, day, money, plural, qty, rs } from '../lib/format'
import { Grid, unmarked, type GridCol } from '../lib/grid'
import { useSearchParams } from '../lib/nav'
import { piecesBody, piecesIn, piecesMissing, tagsMissing, type PieceRow, type Source } from '../lib/pieces'
import { Btn, Check, Confirm, Empty, Field, FormModal, ItemPicker, itemName, MoneyBox, Notice, QtyBox, Seg, Table, Tag, usePrint, useToast, useTry, type Item } from '../lib/ui'
import { CategorySelect, type Category } from './category'
import { PieceRows } from './Pieces'
import { StoreField, useOneStore, useSession } from './session'
import { OlderFirst } from './Stock'
import { Letterhead } from './statement'
import { CloseTool, HelpBox, RecordWindow, SaveBar } from './window'

// The ORDERS window: the orders to suppliers, the order sheet of one of them, and the log of what customers wait for.

type Order = { id: string; number: number; status: string; createdAt: string; expected: string | null; store: string; supplier: string; items: number; value: number }
type FullLine = {
  id: string; variantId: string; sku: string; name: string; label: string; unit: string; trackExpiry: boolean; trackRfid: boolean; serialized: boolean; soldByWeight: boolean; qty: number; received: number; unitCost: number
  caseQty: number; baseStock: number; reorderPoint: number; reorderQty: number; department: string; supplierCode: string | null; onHand: number; onOrder: number; customerOrders: number; sold3Weeks: number; lastYear: number; lastShipment: string | null
}
type Address = { name: string; address1?: string; address?: string; address2: string; city: string; state: string; zip: string; country: string; phone: string; fax: string }
type Full = { id: string; number: number; status: string; storeId: string; supplierId: string; createdAt: string; expected: string | null; header: string; business: string; supplier: Address & { contact: string; accountNo: string }; store: Address; lines: FullLine[] }
type Line = { variantId: string; name: string; sku: string; qty: number | null; unitCost: number | null; onHand: number; onOrder: number; reorderPoint: number; more?: FullLine }
type Draft = { id: string | null; storeId: string; supplierId: string; expected: string; lines: Line[] }
type Hint = { id: string; sku: string; name: string; label: string; supplierId: string | null; onHand: number; coming: number; reorderPoint: number; cost: number; suggest: number }
type Named = { id: string; name: string; active: boolean }

const status: Record<string, [string, '' | 'good' | 'info' | 'warn']> = { draft: ['Not posted', ''], ordered: ['Ordered', 'info'], 'part-received': ['Part received', 'warn'], received: ['Received', 'good'], cancelled: ['Cancelled', ''] }
const q0 = (n?: number | null) => (n ? qty(n) : '')
const cost = (l: { qty: number | null; unitCost: number | null }) => Math.round(((l.qty ?? 0) * (l.unitCost ?? 0)) / 1000)
const toDraft = (o: Full): Draft => ({ id: o.id, storeId: o.storeId, supplierId: o.supplierId, expected: o.expected ?? '', lines: o.lines.map((l) => ({ variantId: l.variantId, name: itemName(l), sku: l.sku, qty: l.qty, unitCost: l.unitCost, onHand: l.onHand, onOrder: l.onOrder, reorderPoint: l.reorderPoint, more: l })) })
const postal = (a: Address) => [a.address1 ?? a.address, a.address2, [a.city, a.state, a.zip].filter(Boolean).join(' '), a.country].filter(Boolean).join('\n')

const browseCols = (zone: string, many: boolean): GridCol<Order>[] => [
  { key: 'n', head: 'Order No.', w: 92, n: true, cell: (o) => <b>{o.number}</b> }, { key: 's', head: 'Supplier', w: 250, grow: true, cell: (o) => o.supplier }, { key: 'st', head: 'Status', w: 130, cell: (o) => <Tag kind={status[o.status][1]}>{status[o.status][0]}</Tag> }, { key: 'd', head: 'Order Date', w: 150, cell: (o) => dateTime(o.createdAt, zone) },
  { key: 'e', head: 'Expected', w: 120, cell: (o) => o.expected && day(o.expected) }, { key: 'i', head: 'Items', w: 76, n: true, cell: (o) => count(o.items) }, { key: 'v', head: 'Order Cost', w: 124, n: true, cell: (o) => money(o.value) }, ...(many ? [{ key: 'store', head: 'Store', w: 150, cell: (o: Order) => o.store }] : [])]

type Tab = 'browse' | 'sheet' | 'waiting'
type Open = 'new' | 'post' | 'ship' | 'del' | 'help' | null
export default function Orders() {
  const { store, stores, zone } = useSession()
  const [params] = useSearchParams()
  const [tab, setTab] = useState<Tab>(params.get('tab') === 'waiting' ? 'waiting' : 'browse')
  const [show, setShow] = useState<'open' | ''>('open')
  const [at, setAt] = useState(unmarked())
  const [open, setOpen] = useState<Open>(params.get('suggest') ? 'new' : null)
  const [edit, setEdit] = useState<Draft | null>(null)
  const [busy, setBusy] = useState(false)
  const list = useApi<Order[]>('/orders' + query({ storeId: store, status: show }))
  const rows = list.data ?? [], mark = at < 0 ? at : Math.min(at, Math.max(0, rows.length - 1)), here = rows[mark] as Order | undefined
  const { data, error, reload } = useApi<Full>(here && tab === 'sheet' && (!edit || edit.id) ? '/orders/' + here.id : null)
  const full = data && data.id === here?.id && edit?.id !== null ? data : undefined
  const sheet = edit ?? (full && toDraft(full)), may = !!sheet && (edit?.id === null || full?.status === 'draft')
  const { print, paper } = usePrint()
  const say = useToast()
  const run = useTry()
  const cols = useMemo(() => browseCols(zone, stores.length > 1 && !store), [zone, stores.length, store])
  const go = (i: number) => { if (edit) say('Save or undo the changes first.', true); else setAt(i) }
  const changed = () => { list.reload(); reload() }
  // Lines without a quantity are only suggestions, as on a blank order sheet of Retail Plus. They are not kept.
  const save = async (): Promise<string | null> => {
    if (!edit) return here?.id ?? null
    const lines = edit.lines.filter((l) => l.qty)
    if (!edit.supplierId || !lines.length) { say(edit.supplierId ? 'Type the quantity for at least one item.' : 'Choose a supplier.', true); return null }
    setBusy(true)
    let id = edit.id
    const ok = await run(async () => { const r = await api<{ id: string } | undefined>('/orders' + (id ? '/' + id : ''), { method: id ? 'PUT' : 'POST', body: { storeId: edit.storeId, supplierId: edit.supplierId, expected: edit.expected || null, lines: lines.map((l) => ({ variantId: l.variantId, qty: l.qty, unitCost: l.unitCost ?? 0 })) } }); id ??= r!.id })
    setBusy(false)
    if (!ok) return null
    if (!edit.id) { setShow('open'); setAt(0) }
    setEdit(null); changed()
    return id
  }
  const post = async () => { const id = await save(); if (id) { await api(`/orders/${id}/order`, { method: 'POST' }); say('Order posted. Print it, or tell the supplier.'); changed() } }
  const start = (d: Draft | null) => { setOpen(null); if (d) setEdit(d); else { setShow('open'); setAt(0); changed() } setTab('sheet') }
  const now = edit?.id === null ? 'draft' : here?.status
  const paperOf = (o: Full) => print(`Purchase order ${o.number}`,
    <div className="sheet-print"><Letterhead header={o.header} business={o.business} store={{ name: o.store.name, address: postal(o.store), phone: o.store.phone, fax: o.store.fax }} />
      <h1>Purchase order {o.number}</h1>
      <div className="two"><address>{o.supplier.name}{o.supplier.contact && `\n${o.supplier.contact}`}{`\n${postal(o.supplier)}`}{o.supplier.phone && `\nTel ${o.supplier.phone}`}{o.supplier.fax && `\nFax ${o.supplier.fax}`}</address><dl><dt>Date</dt><dd>{dateTime(o.createdAt, zone)}</dd>{o.expected && <><dt>Needed by</dt><dd>{day(o.expected)}</dd></>}{o.supplier.accountNo && <><dt>Our account no.</dt><dd>{o.supplier.accountNo}</dd></>}<dt>Deliver to</dt><dd>{o.store.name}</dd></dl></div>
      <table><thead><tr><th>Your code</th><th>Our code</th><th>Description</th><th className="n">Quantity</th><th className="n">Cost each</th><th className="n">Total</th></tr></thead><tbody>{o.lines.map((l) => <tr key={l.id}><td>{l.supplierCode}</td><td>{l.sku}</td><td>{itemName(l)}</td><td className="n">{qty(l.qty)} {l.unit}</td><td className="n">{money(l.unitCost)}</td><td className="n">{money(cost(l))}</td></tr>)}</tbody>
        <tfoot><tr><td colSpan={5}>Total</td><td className="n">{rs(o.lines.reduce((s, l) => s + cost(l), 0))}</td></tr></tfoot></table></div>)
  return (
    <RecordWindow title="ORDERS" sub={tab === 'sheet' && (edit?.id === null ? 'New order, not saved yet' : here && `Order ${here.number}, ${here.supplier}`)} tabs={[['browse', 'Browse'], ['sheet', 'Order Sheet', !here && !edit], ['waiting', 'Customer Orders']]} tab={tab} onTab={setTab} nav={tab === 'sheet' && edit?.id !== null ? { at: mark, total: rows.length, go } : undefined} tools={[
      CloseTool(tab === 'browse' ? undefined : () => setTab('browse')),
      { text: 'Print', icon: <Printer size={19} />, off: !here || !!edit, act: () => void run(async () => paperOf(await api<Full>('/orders/' + here!.id))), title: 'Print this order' },
      { text: 'New', icon: <Plus size={19} />, off: !!edit, act: () => setOpen('new'), title: 'New order' },
      { text: 'Post Order', icon: <Send size={18} />, off: tab === 'waiting' || now !== 'draft', act: () => setOpen('post'), title: 'The order goes to the supplier' },
      { text: 'Post Shipment', icon: <PackageCheck size={19} />, off: tab === 'waiting' || (now !== 'ordered' && now !== 'part-received'), act: () => { setTab('sheet'); setOpen('ship') }, title: 'The goods came in' },
      { text: here?.status === 'part-received' ? 'Close the rest' : 'Del', icon: <Trash2 size={19} />, off: tab === 'waiting' || !!edit || !here || !['draft', 'ordered', 'part-received'].includes(here.status), act: () => setOpen('del') },
      { text: 'Top', icon: <ArrowUpToLine size={19} />, off: tab === 'waiting' || !!edit || !rows.length, act: () => setAt(0) }, { text: 'Bott', icon: <ArrowDownToLine size={19} />, off: tab === 'waiting' || !!edit || !rows.length, act: () => setAt(rows.length - 1) },
      { text: 'Help', icon: <CircleHelp size={19} />, act: () => setOpen('help') }]}>
      {tab === 'browse' && <div className="browse">{list.error && <Notice kind="bad">{list.error}</Notice>}
        <div className="look-for no-print"><span className="label">Show</span><Seg label="Show" value={show} onChange={(s) => { setShow(s); setAt(unmarked()) }} options={[['open', 'Open orders'], ['', 'All orders']]} /></div>
        <div className="panes fit"><Grid paged={['order', 'orders']} label="Orders" cols={cols} count={rows.length} row={(i) => rows[i]} at={mark} onAt={go} onOpen={() => setTab('sheet')} off={(o) => o.status === 'cancelled'} empty={list.loading ? 'Looking…' : show ? 'No open orders. Press New to make one.' : 'No orders yet.'} /></div>
        {rows.length === 100 && <div className="browse-foot"><span className="grow" /><span>The latest 100 orders</span></div>}</div>}
      {tab === 'sheet' && <div className="record">{error && <Notice kind="bad">{error}</Notice>}{!sheet ? !error && <div className="loading" /> : <OrderSheet d={sheet} full={full} may={may} put={(p) => setEdit({ ...sheet, ...p })} />}
        <SaveBar dirty={!!edit} busy={busy} error="" onSave={() => void save().then((id) => { if (id) say('Order saved') })} onUndo={() => { if (edit?.id === null) setTab('browse'); setEdit(null) }} /></div>}
      {tab === 'waiting' && <div className="record"><Waiting /></div>}

      {open === 'new' && <NewOrder onClose={() => setOpen(null)} onMade={start} />}
      {open === 'post' && <Confirm title="Post this order?" action="Post Order" look="primary" onClose={() => setOpen(null)} onYes={post}><p>The items count as on order from now on, and the order can no longer be changed. Sending it to the supplier is up to you: print it, or call them.</p></Confirm>}
      {open === 'ship' && full && <Shipment order={full} onClose={() => setOpen(null)} onDone={() => { changed(); setTab('browse') }} />}
      {open === 'del' && here && <Confirm title={here.status === 'part-received' ? 'Close the rest of this order?' : `Cancel order ${here.number}?`} action={here.status === 'part-received' ? 'Close the rest' : 'Cancel the order'} onClose={() => setOpen(null)} onYes={async () => { await api(`/orders/${here.id}/cancel`, { method: 'POST' }); changed(); setTab('browse') }}><p>{here.status === 'part-received' ? 'What has arrived stays in stock. Nothing more is expected.' : here.status === 'draft' ? 'It stays on record as cancelled.' : 'Tell the supplier too. This only changes your own record.'}</p></Confirm>}
      {open === 'help' && <HelpBox title="Orders" onClose={() => setOpen(null)}>
        <p><b>New</b> makes an order in one of five ways: an empty sheet, what is at its reorder point, one or two weeks of sales, or the sales of the same month last year.</p><p>Change the quantities on the <b>Order Sheet</b>. Then press <b>Post Order</b>, and print it for the supplier.</p>
        <p>When the goods arrive, press <b>Post Shipment</b>. It adds them to stock and gives every piece its own EPC. Shipping costs are shared over the items.</p><p><b>Customer Orders</b> is the log of goods that customers are waiting for.</p></HelpBox>}
      {paper}
    </RecordWindow>
  )
}

/** One order as a sheet, with the columns of the old one: what there is, what is coming, and how it sells. */
function OrderSheet({ d, full, may, put }: { d: Draft; full?: Full; may: boolean; put: (p: Partial<Draft>) => void }) {
  const { stores, zone } = useSession()
  const { data: suppliers } = useApi<Named[]>('/suppliers')
  const change = (l: Line, p: Partial<Line>) => put({ lines: d.lines.map((x) => (x === l ? { ...x, ...p } : x)) })
  const add = (i: Item) => { if (!d.lines.some((l) => l.variantId === i.id)) put({ lines: [{ variantId: i.id, name: itemName(i), sku: i.sku, qty: i.reorderQty || 1000, unitCost: i.cost ?? 0, onHand: i.onHand, onOrder: 0, reorderPoint: 0 }, ...d.lines] }) }
  const filled = d.lines.filter((l) => l.qty)
  return (
    <div className="stack">
      <div className="grid3">
        <Field label="Supplier"><select disabled={!may} value={d.supplierId} onChange={(e) => put({ supplierId: e.target.value })}><option value="">Choose a supplier</option>{suppliers?.filter((s) => s.active || s.id === d.supplierId).map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}</select></Field>
        {stores.length > 1 && <Field label="Deliver to"><select disabled={!may} value={d.storeId} onChange={(e) => put({ storeId: e.target.value })}>{stores.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}</select></Field>}
        <Field label="Expected"><input type="date" disabled={!may} value={d.expected} onChange={(e) => put({ expected: e.target.value })} /></Field>
      </div>
      {full && <div className="row wrap"><Tag kind={status[full.status][1]}>{status[full.status][0]}</Tag><span className="muted small">Made {dateTime(full.createdAt, zone)}</span></div>}
      {may && <ItemPicker key={d.lines.length} storeId={d.storeId} placeholder="Add an item by name, SKU or barcode" onPick={add} />}
      <section className="card"><div className="table-wrap"><table className="list order-sheet"><thead><tr><th className="n">Order Qty</th><th>Description</th><th>Code</th><th className="n">Case Qty</th><th className="n">Cost Each</th><th className="n">Order Cost</th><th className="n">Qty Recvd</th><th className="n">In Stock</th><th className="n">On Order</th><th className="n">Base Stock</th><th className="n">Reorder Point</th><th className="n">Reorder Qty</th><th className="n">Back Orders</th><th className="n">Sold a Week</th><th className="n">Last Year</th><th>Last Shipment</th><th>Dept</th><th>Supplier Code</th>{may && <th />}</tr></thead>
        <tbody>{d.lines.length === 0 && <tr><td colSpan={19}><Empty>{may ? 'No items yet. Find one above.' : 'This order is empty.'}</Empty></td></tr>}
          {d.lines.map((l) => { const x = l.more; return <tr key={l.variantId} className={may && !l.qty ? 'off' : ''}>
            <td className="n">{may ? <QtyBox aria-label={`Order quantity of ${l.name}`} placeholder="0" value={l.qty} onChange={(n) => change(l, { qty: n })} style={{ width: 84 }} /> : <b>{qty(l.qty ?? 0)}</b>}</td><td className="strong">{l.name}</td><td className="mono">{l.sku}</td><td className="n">{q0(x?.caseQty)}</td>
            <td className="n">{may ? <MoneyBox aria-label={`Cost of ${l.name}`} value={l.unitCost} onChange={(c) => change(l, { unitCost: c })} style={{ width: 100 }} /> : money(l.unitCost ?? 0)}</td><td className="n">{l.qty ? money(cost(l)) : ''}</td><td className="n">{q0(x?.received)}</td><td className="n">{qty(l.onHand)}</td><td className="n">{q0(l.onOrder)}</td><td className="n">{q0(x?.baseStock)}</td><td className="n">{q0(l.reorderPoint)}</td><td className="n">{q0(x?.reorderQty)}</td>
            <td className="n">{q0(x?.customerOrders)}</td><td className="n">{x?.sold3Weeks ? qty(Math.round(x.sold3Weeks / 300) * 100) : ''}</td><td className="n">{q0(x?.lastYear)}</td><td>{x?.lastShipment && day(x.lastShipment.slice(0, 10))}</td><td>{x?.department}</td><td>{x?.supplierCode}</td>
            {may && <td className="n"><Btn look="quiet" size="small" square aria-label={`Remove ${l.name}`} icon={<Trash2 size={16} />} onClick={() => put({ lines: d.lines.filter((y) => y !== l) })} /></td>}</tr> })}</tbody>
        {d.lines.length > 0 && <tfoot><tr><td className="n">{plural(filled.length, 'item')}</td><td colSpan={4}>Total</td><td className="n">{money(filled.reduce((s, l) => s + cost(l), 0))}</td><td colSpan={may ? 13 : 12} /></tr></tfoot>}</table></div></section>
      {may && d.lines.some((l) => !l.qty) && <p className="muted small">Items without a quantity are left out when you save.</p>}
    </div>
  )
}

type Method = 'reorder' | 'week' | 'weeks' | 'month' | 'blank'
const METHODS: [Method, string, string][] = [['reorder', 'Reorder Points', 'Everything at or below its reorder point.'], ['week', '1 Week Of Stock', 'Enough for one week, by the sales of the last three weeks.'], ['weeks', '2 Weeks Of Stock', 'Enough for two weeks, by the sales of the last three weeks.'], ['month', 'Monthly Sales', 'What was sold in this month last year, plus the base stock.'], ['blank', 'Blank', 'Every item of the supplier, and you type the quantities.']]
function NewOrder({ onClose, onMade }: { onClose: () => void; onMade: (d: Draft | null) => void }) {
  const { data: suppliers } = useApi<Named[]>('/suppliers')
  const { data: categories } = useApi<Category[]>('/categories')
  const [storeId, setStoreId] = useOneStore()
  const [method, setMethod] = useState<Method>('reorder')
  const [supplierId, setSupplier] = useState('')
  const [categoryId, setCategory] = useState('')
  const [flagged, setFlagged] = useState(false)
  const say = useToast()
  return (
    <FormModal title="NEW ORDER" action="Make the order" width={560} disabled={!storeId || (method === 'blank' && !supplierId)} onClose={onClose} save={async () => {
      const hints = await api<Hint[]>('/orders/suggested' + query({ storeId, method, supplierId, categoryId, flagged: flagged || undefined }))
      if (method === 'blank') { onMade({ id: null, storeId, supplierId, expected: '', lines: hints.map((h) => ({ variantId: h.id, name: itemName(h), sku: h.sku, qty: null, unitCost: h.cost, onHand: h.onHand, onOrder: h.coming, reorderPoint: h.reorderPoint })) }); return }
      if (!hints.length) throw new Error('Nothing needs to be ordered this way. What is low may be on order already.')
      const groups = supplierId ? [supplierId] : [...new Set(hints.map((h) => h.supplierId))].filter((s): s is string => !!s && !!suppliers?.find((x) => x.id === s)?.active)
      const left = hints.filter((h) => !supplierId && !groups.includes(h.supplierId ?? ''))
      if (!groups.length) throw new Error(`${plural(left.length, 'item')} to order, but without a supplier. Choose the supplier here.`)
      for (const g of groups) await api('/orders', { body: { storeId, supplierId: g, expected: null, lines: hints.filter((h) => supplierId || h.supplierId === g).slice(0, 500).map((h) => ({ variantId: h.id, qty: h.suggest, unitCost: h.cost })) } })
      say((groups.length > 1 ? `${groups.length} orders made, one for each supplier.` : 'Order made. Check the quantities.') + (left.length ? ` ${plural(left.length, 'item')} without a supplier left out.` : ''))
      onMade(null) }}>
      <fieldset className="group"><legend>How to work it out</legend>{METHODS.map(([k, text, help]) => <label key={k} className="check"><input type="radio" name="method" data-first={k === 'reorder' ? '' : undefined} checked={method === k} onChange={() => setMethod(k)} /><span><b>{text}</b><br /><span className="small muted">{help}</span></span></label>)}</fieldset>
      <div className="grid2"><Field label="Supplier" help={method === 'blank' ? undefined : 'All makes one order for each supplier.'}><select value={supplierId} onChange={(e) => setSupplier(e.target.value)}><option value="">{method === 'blank' ? 'Choose a supplier' : 'All suppliers'}</option>{suppliers?.filter((s) => s.active).map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}</select></Field>
        <div className="field"><span>Department</span><CategorySelect label="Department" value={categoryId} onChange={setCategory} categories={categories} all="All departments" /></div></div>
      <StoreField value={storeId} onChange={setStoreId} label="Deliver to" />
      <Check checked={flagged} onChange={setFlagged}>Only items selected in Inventory</Check>
    </FormModal>
  )
}

/** POST SHIPMENT: what came in goes into stock, with an EPC for each piece, and the supplier's invoice goes on their account. */
function Shipment({ order, onClose, onDone }: { order: Full; onClose: () => void; onDone: () => void }) {
  const { today } = useSession()
  const due = order.lines.filter((l) => l.received < l.qty)
  const [got, setGot] = useState(() => Object.fromEntries(due.map((l) => [l.id, { qty: (l.qty - l.received) as number | null, batchNo: '', expires: '', from: 'read' as Source, rows: [] as PieceRow[] }])))
  const [invoice, setInvoice] = useState('')
  const [pay, setPay] = useState(addDays(today, 30))
  const [extra, setExtra] = useState<number | null>(null)
  const [flag, setFlag] = useState(true)
  const [others, setOthers] = useState(true)
  const [entering, setEntering] = useState<string | null>(null)
  const pieces = (l: FullLine) => piecesIn(got[l.id].qty, l.soldByWeight)
  const body = (l: FullLine) => piecesBody(got[l.id].rows, pieces(l), l.serialized && got[l.id].from === 'none' ? 'give' : got[l.id].from)
  const missing = due.find((l) => l.serialized && got[l.id].qty && (!pieces(l) || piecesMissing(got[l.id].rows, pieces(l))))
  const dateless = due.find((l) => l.trackExpiry && got[l.id].qty && !got[l.id].expires)
  const unread = due.find((l) => got[l.id].qty && tagsMissing(got[l.id].rows, pieces(l), got[l.id].from) > 0)
  const say = useToast()
  const put = (id: string, p: Partial<(typeof got)[string]>) => setGot((g) => ({ ...g, [id]: { ...g[id], ...p } }))
  const value = due.reduce((s, l) => s + Math.round(((got[l.id].qty ?? 0) * l.unitCost) / 1000), 0)
  return (
    <FormModal title={`POST SHIPMENT, order ${order.number}`} action="Post Shipment" look="primary" width={880} onClose={onClose} disabled={!invoice.trim() || !!missing || !!dateless || !!unread} save={async () => {
      const r = await api<{ status: string; epcs: number }>(`/orders/${order.id}/receive`, { body: { invoice, due: pay || null, extra: extra ?? 0, flag, unflagOthers: flag && others, lines: due.filter((l) => got[l.id].qty).map((l) => ({ lineId: l.id, qty: got[l.id].qty, batchNo: got[l.id].batchNo, expires: got[l.id].expires || null, ...body(l) })) } })
      say(`${r.status === 'received' ? 'All received.' : 'Received. The rest is still on order.'}${r.epcs ? ` ${plural(r.epcs, 'EPC')} saved.` : ''}`); onDone() }}>
      <div className="grid2"><Field label="Supplier's invoice number"><input data-first="" maxLength={60} value={invoice} onChange={(e) => setInvoice(e.target.value)} /></Field><Field label="Pay by"><input type="date" value={pay} onChange={(e) => setPay(e.target.value)} /></Field>
        <Field label="Shipping cost" help="It is shared over the items, so their average cost is right."><MoneyBox placeholder="0" value={extra} onChange={setExtra} /></Field><div className="field"><span>Invoice value</span><div className="num strong" style={{ fontSize: '1.35rem', paddingTop: 6 }}>{rs(value)}</div></div></div>
      {due.map((l) => <div key={l.id} className="card pad stack tight">
        <div className="row wrap"><div className="grow"><div className="strong">{itemName(l)}</div><div className="small muted">{l.sku}, {qty(l.qty - l.received)} {l.unit} due at {money(l.unitCost)}</div></div>
          <div style={{ width: 110 }}><Field label="Arrived"><QtyBox value={got[l.id].qty} onChange={(n) => put(l.id, { qty: n })} /></Field></div>
          {<><div style={{ width: 160 }}><Field label={l.trackExpiry ? 'Expiry date' : 'Expiry (if any)'}><input type="date" value={got[l.id].expires} onChange={(e) => put(l.id, { expires: e.target.value })} /></Field></div><div style={{ width: 120 }}><Field label="Batch (optional)"><input value={got[l.id].batchNo} onChange={(e) => put(l.id, { batchNo: e.target.value })} /></Field></div></>}
          {pieces(l) > 0 && <Btn icon={<Nfc size={17} />} aria-expanded={entering === l.id} onClick={() => setEntering(entering === l.id ? null : l.id)}>{l.serialized ? `${got[l.id].rows.slice(0, pieces(l)).filter((r) => r.serial.trim()).length} of ${pieces(l)} serial numbers` : got[l.id].from === 'read' ? `${pieces(l) - tagsMissing(got[l.id].rows, pieces(l), 'read')} of ${pieces(l)} tags read` : body(l).make + body(l).pieces.length ? plural(pieces(l), 'EPC') : 'No EPCs'}</Btn>}</div>
        {!!got[l.id].qty && (!l.trackExpiry || got[l.id].expires) && <OlderFirst storeId={order.storeId} variantId={l.variantId} expires={got[l.id].expires} />}
        {entering === l.id && pieces(l) > 0 && <PieceRows variantId={l.variantId} storeId={order.storeId} n={pieces(l)} from={got[l.id].from} onFrom={(from) => put(l.id, { from })} serialized={l.serialized} rows={got[l.id].rows} onRows={(r) => put(l.id, { rows: r })} />}
      </div>)}
      <div className="stack tight"><Check checked={flag} onChange={setFlag}>Select these items in Inventory, so their labels can be printed there</Check>{flag && <Check checked={others} onChange={setOthers}>Take the ticks off all other items first</Check>}</div>
      {missing && <Notice>{itemName(missing)} needs a serial number for each piece.</Notice>}{!missing && dateless && <Notice>{itemName(dateless)} needs an expiry date.</Notice>}{!missing && !dateless && unread && <Notice>{`${itemName(unread)}: ${plural(tagsMissing(got[unread.id].rows, pieces(unread), 'read'), 'tag')} not read yet.`}</Notice>}
    </FormModal>
  )
}

type Wait = { id: string; number: number; storeId: string; store: string; name: string; company: string; phone: string; orderedAt: string; description: string; sku: string; unitPrice: number; qty: number; paid: boolean; receiptNo: string; note: string; status: string; doneAt: string | null; soldBy: string | null; onHand: number }
/** The Customer Order Log. */
function Waiting() {
  const { store, stores, zone, today } = useSession()
  const [q, setQ] = useState('')
  const [which, setWhich] = useState<'open' | 'all'>('open')
  const { data, loading, error, reload } = useApi<Wait[]>('/customer-orders' + query({ storeId: store, status: which, q }))
  const [add, setAdd] = useState(false)
  const [drop, setDrop] = useState<Wait | null>(null)
  const { print, paper } = usePrint()
  const sheet = () => print(`Customer orders ${today}`, <div className="sheet-print"><h1>Customer orders</h1><table><thead><tr><th>Name</th><th>Phone</th><th>Ordered</th><th>Item</th><th className="n">Quantity</th><th className="n">Price</th></tr></thead><tbody>{data!.map((o) => <tr key={o.id}><td>{o.name}</td><td>{o.phone}</td><td>{dateTime(o.orderedAt, zone)}</td><td>{o.description}</td><td className="n">{qty(o.qty)}</td><td className="n">{o.paid ? 'Paid' : money(o.unitPrice)}</td></tr>)}</tbody></table></div>)
  return (
    <div className="stack">
      <div className="row wrap"><input className="input" style={{ maxWidth: 320 }} aria-label="Find a customer order" placeholder="Name, phone or item" value={q} onChange={(e) => setQ(e.target.value)} /><Seg label="Show" value={which} onChange={setWhich} options={[['open', 'Waiting'], ['all', 'All']]} /><span className="grow" /><Btn icon={<Printer size={17} />} disabled={!data?.length} onClick={sheet}>Print</Btn><Btn look="primary" icon={<Plus size={17} />} onClick={() => setAdd(true)}>New customer order</Btn></div>
      <section className="card"><Table what={['order', 'orders']} about={q + which} rows={data} loading={loading} error={error} rowKey={(o) => o.id} off={(o) => o.status !== 'open'} empty={q ? `Nothing matches “${q}”.` : 'Nobody is waiting for anything.'} cols={[
        { head: 'Name', cell: (o) => <><b>{o.name}</b><div className="sub">{[o.company, o.phone].filter(Boolean).join(', ')}</div></> }, { head: 'Ordered', cell: (o) => <>{dateTime(o.orderedAt, zone)}<div className="sub">{[o.soldBy, stores.length > 1 && !store && o.store].filter(Boolean).join(', ')}</div></> }, { head: 'Item', cell: (o) => <>{o.description}<div className="sub">{o.sku}{o.note && `, ${o.note}`}</div></> },
        { head: 'Unit price', n: true, cell: (o) => <>{money(o.unitPrice)}{o.paid && <div className="sub">Paid on {o.receiptNo}</div>}</> }, { head: 'Quantity', n: true, cell: (o) => <b>{qty(o.qty)}</b> }, { head: 'In stock', n: true, cell: (o) => <span className={o.onHand >= o.qty ? '' : 'short'}>{qty(o.onHand)}</span> },
        { head: '', n: true, cell: (o) => (o.status === 'open' ? <Btn size="small" look="quiet" onClick={() => setDrop(o)}>Cancel</Btn> : <Tag kind={o.status === 'filled' ? 'good' : ''}>{o.status === 'filled' ? 'Handed over' : 'Cancelled'}</Tag>) }]} /></section>
      <p className="muted small">The cashier hands the goods over at the till: Special, then Orders.</p>
      {add && <NewWait onClose={() => setAdd(false)} onDone={reload} />}
      {drop && <Confirm title={`Cancel the order of ${drop.name}?`} action="Cancel the order" onClose={() => setDrop(null)} onYes={async () => { await api(`/customer-orders/${drop.id}/cancel`, { method: 'POST' }); reload() }}><p>{qty(drop.qty)} × {drop.description}. It stays on record as cancelled.</p>{drop.paid && <Notice kind="warn">It was paid on {drop.receiptNo}. Give the money back with a return at the till.</Notice>}</Confirm>}
      {paper}
    </div>
  )
}

function NewWait({ onClose, onDone }: { onClose: () => void; onDone: () => void }) {
  const [storeId, setStoreId] = useOneStore()
  const [item, setItem] = useState<Item | null>(null)
  const [f, set] = useState({ name: '', phone: '', qty: 1000 as number | null, unitPrice: null as number | null, note: '' })
  const say = useToast()
  return (
    <FormModal title="New customer order" width={500} disabled={!item || !f.name.trim() || !f.qty || !storeId} onClose={onClose} save={async () => { await api('/customer-orders', { body: { ...f, variantId: item!.id, storeId } }); say('Customer order saved'); onDone() }}>
      {item ? <div className="row chosen"><b className="grow clip">{itemName(item)}</b><span className="muted small">{qty(item.onHand)} in stock</span><Btn size="small" look="quiet" onClick={() => setItem(null)}>Change</Btn></div> : <div className="field"><span>Item</span><ItemPicker storeId={storeId} autoFocus onPick={(i) => { setItem(i); set({ ...f, unitPrice: i.price }) }} /></div>}
      <div className="grid2"><Field label="Customer's name"><input maxLength={120} value={f.name} onChange={(e) => set({ ...f, name: e.target.value })} /></Field><Field label="Phone"><input maxLength={30} inputMode="tel" value={f.phone} onChange={(e) => set({ ...f, phone: e.target.value })} /></Field><Field label="Quantity"><QtyBox value={f.qty} onChange={(n) => set({ ...f, qty: n })} /></Field><Field label="Price for one"><MoneyBox value={f.unitPrice} onChange={(n) => set({ ...f, unitPrice: n })} /></Field></div>
      <StoreField value={storeId} onChange={setStoreId} /><Field label="Note (optional)"><input maxLength={300} value={f.note} onChange={(e) => set({ ...f, note: e.target.value })} /></Field>
    </FormModal>
  )
}
