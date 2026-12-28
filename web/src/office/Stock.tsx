import { useEffect, useId, useRef, useState, type ReactNode } from 'react'
import { Go, NavLink, useNavigate, useSearchParams } from '../lib/nav'
import { ArrowLeft, ArrowLeftRight, ArrowRight, Boxes, CircleCheck, CircleHelp, ClipboardList, Coins, Download, FileUp, Nfc, PackageMinus, PackagePlus, PackageX, Play, PlugZap, Plus, ScanBarcode, Search, Siren, Square, Trash2, Undo2 } from 'lucide-react'
import { api, query, useApi } from '../lib/api'
import { useLiveApi } from '../lib/live'
import { cleanEpc } from '../lib/epc'
import { beep } from '../lib/sound'
import { best } from '../lib/look'
import { ago, count, dateTime, day, money, plural, qty, rsShort } from '../lib/format'
import { Btn, Check, Confirm, Empty, Field, FindBox, FormModal, ItemPicker, itemName, Modal, Notice, PAGE, Pager, QtyBox, SearchBox, Seg, Table, Tag, colsBy, useToast, useTry, type By, type Item } from '../lib/ui'
import { HANDHELD } from '../lib/handheld'
import { HandheldButton } from './Handheld'
import { StoreField, useOneStore, useSession } from './session'
import { CategorySelect, CategoryTag, ItemCell, type Category } from './category'
import { leftText, useLeaving } from './Leaving'
import { Tile } from './tile'
import { NewItem } from './NewItem'
import { MadeTag, PiecesDone, PieceRows } from './Pieces'
import { epcsIn, MOST, piecesBody, piecesIn, piecesMissing, tagsMissing, type PieceRow, type Source } from '../lib/pieces'
import { levelMark, olderText, type Limits, type Mark } from '../lib/levels'

export default function Stock({ children }: { children: ReactNode }) {
  const { can } = useSession()
  return (
    <div className="page">
      <div className="tabs no-print">{can('stock') && <><NavLink to="/stock" end>Stock levels</NavLink><NavLink to="/stock/counts">Counts</NavLink><NavLink to="/stock/transfers">Transfers</NavLink></>}{can('stock', 'rfid') && <NavLink to="/stock/rfid">RFID</NavLink>}{can('stock', 'purchasing', 'reports') && <NavLink to="/stock/fifo">Old and new stock</NavLink>}</div>
      {children}
    </div>
  )
}

export function Items() {
  const { can } = useSession()
  return can('stock') ? <Levels /> : <Go to="/stock/rfid" />
}

/** The list of counts, or one of them when the address names it. */
export function Counts() {
  const [params] = useSearchParams()
  const id = params.get('id')
  return id ? <CountPage key={id} id={id} /> : <CountList />
}

// ---------- levels ----------

type Level = { id: string; productId: string; photo: string | null; category: string; price: number; storeId: string; store: string; name: string; label: string; sku: string; unit: string; onHand: number; known: boolean; reorderPoint: number; reorderQty: number; expires: string | null; trackRfid: boolean; serialized: boolean; soldByWeight: boolean; bin: string; epcs: number; epc: string | null; barcode: string | null; supplier: string | null }
export const moveName: Record<string, string> = { sale: 'Sold', return: 'Returned', void: 'Void', adjust: 'Adjusted', count: 'Counted', received: 'Received', opening: 'Opening stock', 'transfer-in': 'Transfer in', 'transfer-out': 'Transfer out', case: 'Case opened' }

/** `where` names the stores it is about, when others have enough. */
export const markTag = (m: Mark, where = '') => m && <Tag kind={m === 'low' ? 'warn' : m === 'high' ? 'info' : 'bad'}>{{ out: 'Out of stock', critical: 'Critical', low: 'Low', high: 'High' }[m]}{where && `, ${where}`}</Tag>

function levelTag(r: Level, limits: Limits) {
  if (r.onHand < 0) return <Tag kind="bad">Below zero</Tag>
  return markTag(levelMark(r.onHand, r.reorderPoint, limits, r.known))
}

function Levels() {
  const { store, stores, today, can } = useSession()
  const [params, setParams] = useSearchParams()
  const show = params.get('show') ?? ''
  const asked = params.get('add')
  const [adding, setAdding] = useState<'' | 'stock' | 'tags' | 'item'>(asked === 'stock' ? 'stock' : asked === 'tags' && can('rfid') ? 'tags' : asked === 'item' && can('products') ? 'item' : '')
  const added = () => { setAdding(''); if (params.has('add')) setParams({}, { replace: true }); changed() }
  const [{ q, by }, find] = useState<{ q: string; by: By }>({ q: '', by: '' })
  const [page, setPage] = useState(0)
  const [open, setOpen] = useState<Level | null>(null)
  const go = useNavigate()
  const [categoryId, setCategory] = useState('')
  const { data: categories } = useApi<Category[]>('/categories')
  const { data, loading, error, reload } = useLiveApi<{ total: number; rows: Level[]; limits: Limits }>('/stock' + query({ q, by, storeId: store, categoryId, show, page, size: PAGE }))
  const { data: sum, reload: reloadSum } = useLiveApi<{ items: number; in: number; out: number; low: number; high: number; value: number | null }>('/stock/summary' + query({ storeId: store }))
  const changed = () => { reload(); reloadSum() }
  const tile = (to: string, icon: ReactNode, tone: 'plain' | 'green' | 'amber' | 'red', label: string, value: number, note: string) => <Tile icon={icon} tone={tone} label={label} value={count(value)} note={note} to={'/stock' + query({ show: to })} on={show === to} onClick={() => setPage(0)} />
  return (
    <>
      <div className="page-head"><div><h1>Stock levels</h1><p>How many are left in each store.</p></div><div className="row wrap">{can('rfid') && <Btn icon={<Nfc size={18} />} onClick={() => setAdding('tags')}>Add stock with tags</Btn>}<Btn look={can('products') ? undefined : 'primary'} icon={<PackagePlus size={18} />} onClick={() => setAdding('stock')}>Add stock</Btn>{can('products') && <Btn look="primary" icon={<Plus size={18} />} onClick={() => setAdding('item')}>New item</Btn>}</div></div>
      {sum && <div className="tiles">{tile('', <Boxes size={20} />, 'plain', 'All items', sum.items, stores.length > 1 && !store ? 'Counted once for each store' : 'Sizes and colours counted separately')}{tile('in', <CircleCheck size={20} />, 'green', 'In stock', sum.in, 'Ready to sell')}{tile('low', <PackageMinus size={20} />, 'amber', 'Running low', sum.low, 'Order more of these')}{tile('out', <PackageX size={20} />, 'red', 'Out of stock', sum.out, 'Nothing left to sell')}
        {sum.value !== null && <Tile icon={<Coins size={20} />} tone="plain" label="Stock value" value={rsShort(sum.value)} note="What you paid for it" />}</div>}
      <div className="filters"><FindBox q={q} by={by} onFind={(q, by) => { find({ q, by }); setPage(0) }} />
        <CategorySelect label="Department" all="All departments" value={categoryId} onChange={(id) => { setCategory(id); setPage(0) }} categories={categories} />
        <Seg label="Show" value={show} onChange={(s) => { setPage(0); setParams(s ? { show: s } : {}) }} options={[['', 'All'], ['in', 'In stock'], ['low', 'Running low'], ['out', 'Out of stock'], ['high', 'High'], ['expiring', 'Expiring'], ['negative', 'Below zero']]} /></div>
      <section className="card"><Table rows={data?.rows} loading={loading} error={error} rowKey={(r) => r.id + r.storeId} onRow={setOpen} empty={q ? `Nothing matches “${q}”.` : show || categoryId ? 'Nothing to show here.' : 'No items yet. Press New item to add the first one.'} cols={colsBy<Level>([
        { head: 'SKU', by: 'sku', cell: (r) => <span className="mono">{r.sku}</span> }, { head: 'Barcode', by: 'barcode', only: true, cell: (r) => <span className="mono">{r.barcode}</span> }, { head: 'Supplier', by: 'supplier', only: true, cell: (r) => r.supplier }, { head: 'Description', by: 'name', cell: (r) => <ItemCell id={r.productId} photo={r.photo} name={itemName(r)} sub={r.bin && `Place: ${r.bin}`} category={r.category} categories={categories} /> }, { head: 'Department', by: 'dept', cell: (r) => <CategoryTag name={r.category} categories={categories} /> }, ...(stores.length > 1 && !store ? [{ head: 'Store', cell: (r: Level) => r.store }] : []),
        { head: '', cell: (r) => <span className="row wrap" style={{ gap: 5 }}>{levelTag(r, data!.limits)}{r.expires && (r.expires < today ? <Tag kind="bad">Expired {day(r.expires)}</Tag> : <Tag>Expires {day(r.expires)}</Tag>)}</span> },
        { head: 'EPC', by: 'epc', cell: (r) => (r.epc ? <span className="mono small">{r.epc}{!q && r.epcs > 1 && ` +${count(r.epcs - 1)}`}</span> : r.epcs > 0 && <span style={{ whiteSpace: 'nowrap' }}>{plural(r.epcs, 'EPC')}</span>) },
        { head: 'Price', n: true, cell: (r) => money(r.price) }, { head: 'Reorder at', n: true, cell: (r) => (r.reorderPoint ? qty(r.reorderPoint) : '') }, { head: 'In stock', n: true, cell: (r) => <b>{qty(r.onHand)}{r.unit !== 'pc' && ` ${r.unit}`}</b> }], by)} />
        {data && <Pager page={page} total={data.total} what={['item', 'items']} onPage={setPage} />}</section>
      {open && <Moves level={data?.rows.find((r) => r.id === open.id && r.storeId === open.storeId) ?? open} onClose={() => setOpen(null)} onChanged={() => { setOpen(null); changed() }} onEdit={() => go('/products' + query({ q: open.sku, by: 'sku', tab: 'detail' }))} />}
      {adding === 'item' && <NewItem onClose={added} onSaved={changed} />}
      {adding === 'tags' && <LinkDialog add onClose={added} />}
      {adding === 'stock' && <AddStock onClose={added} />}
    </>
  )
}

/** More of an item that did not come on a supplier order. Fifty pieces get fifty EPCs, or keep the ones the company put on them. */
export function AddStock({ first, onClose }: { first?: Item; onClose: () => void }) {
  const { stores, can } = useSession()
  const [storeId, setStoreId] = useOneStore()
  const [item, setItem] = useState<Item | null>(first ?? null)
  const [n, setN] = useState<number | null>(null)
  const [reason, setReason] = useState('New stock')
  const [from, setFrom] = useState<Source>('read')
  const [rows, setRows] = useState<PieceRow[]>([])
  const [dates, setDates] = useState(noDates)
  const [reading, setReading] = useState(false)
  const [done, setDone] = useState<{ entryId: string; epcs: string[]; onHand: number } | null>(null)
  const say = useToast()
  const pieces = item ? piecesIn(n, item.soldByWeight) : 0, serialized = !!item?.serialized
  if (reading) return <LinkDialog add first={item!} at={storeId} onClose={onClose} />
  if (done) return <PiecesDone title="Stock added" text={`${itemName(item!)}: ${plural(done.epcs.length, 'piece')} added, ${from === 'read' ? 'with the EPCs that were on them' : 'each with its own EPC'}. ${qty(done.onHand)} in stock now.`} epcs={done.epcs} read={from === 'read'} entryId={done.entryId} onClose={onClose} />
  return (
    <FormModal title="Add stock" action="Add to stock" width={item ? 640 : 480} onClose={onClose} disabled={!item || !n || (item.trackExpiry && !dates.expires) || !reason.trim() || (serialized && (!pieces || piecesMissing(rows, pieces))) || tagsMissing(rows, pieces, from) > 0}
      save={async () => {
        const r = await api<{ onHand: number; entryId: string; epcs: string[] }>('/stock/add', { body: { storeId, variantId: item!.id, qty: n, reason, expires: dates.expires || null, batchNo: dates.batchNo, ...piecesBody(rows, pieces, serialized && from === 'none' ? 'give' : from) } })
        if (r.epcs.length) { setDone(r); return 'stay' }
        say(`${itemName(item!)}: ${qty(r.onHand)} in stock`)
      }}>
      {(!item || first) && <StoreField value={storeId} onChange={setStoreId} />}
      {!item ? <div className="field"><span>Item</span><ItemPicker storeId={storeId} autoFocus data-first onPick={setItem} /></div>
        : <><div className="row between"><div><div className="strong">{itemName(item)}</div><div className="small muted">{item.sku}{!first && <>{stores.length > 1 && `, ${stores.find((s) => s.id === storeId)?.name}`}. {qty(item.onHand)} in stock now.</>}</div></div>{!first && <Btn size="small" onClick={() => { setItem(null); setN(null); setRows([]) }}>Another item</Btn>}</div>
          {!serialized && !item.soldByWeight && can('rfid') && !n && <div className="card pad row wrap"><Nfc size={22} aria-hidden /><span className="grow"><b>Did the company put RFID tags on them?</b><br /><span className="small muted">Read the tags. Each piece keeps its own EPC, and they are counted for you.</span></span><Btn look="primary" onClick={() => setReading(true)}>Read the tags</Btn></div>}
          <Field label={`How many to add (${item.unit})`}><QtyBox key={item.id} autoFocus value={n} onChange={setN} /></Field>
          <Dates need={item.trackExpiry} value={dates} onChange={setDates} />
          {(!item.trackExpiry || dates.expires) && <OlderFirst storeId={storeId} variantId={item.id} expires={dates.expires} />}
          {serialized && !!n && !pieces && <Notice kind="warn">Type a whole number. Each piece has its own serial number.</Notice>}
          {pieces > 0 && <PieceRows variantId={item.id} storeId={storeId} n={pieces} from={from} onFrom={setFrom} serialized={serialized} must={item.trackRfid} rows={rows} onRows={setRows} />}
          <Field label="Reason" help="Kept on record with your name."><input list="add-reasons" value={reason} onChange={(e) => setReason(e.target.value)} /></Field><datalist id="add-reasons">{['New stock', 'Found', 'Entered wrongly before'].map((r) => <option key={r} value={r} />)}</datalist></>}
    </FormModal>
  )
}

const noDates = { expires: '', batchNo: '' }
/** The date and batch printed on new stock. With them the FIFO report knows which pieces are older. */
function Dates({ need, value, onChange }: { need: boolean; value: typeof noDates; onChange: (v: typeof noDates) => void }) {
  const { today } = useSession()
  return (
    <>
      <div className="grid2"><Field label={need ? 'Expiry date' : 'Expiry date (if it has one)'}><input type="date" value={value.expires} onChange={(e) => onChange({ ...value, expires: e.target.value })} /></Field>
        <Field label="Batch number (optional)"><input maxLength={40} value={value.batchNo} onChange={(e) => onChange({ ...value, batchNo: e.target.value })} /></Field></div>
      {value.expires && value.expires < today && <Notice kind="warn">This date is past. The tills will refuse these pieces.</Notice>}
    </>
  )
}

/** Said before new stock goes on the shelf, so the older pieces do not end up behind it. */
export function OlderFirst({ storeId, variantId, expires }: { storeId: string; variantId: string; expires: string }) {
  const { data } = useApi<{ older: number; later: number; since: string | null }>(storeId ? '/stock/fifo/older' + query({ storeId, variantId, expires }) : null)
  const text = data && olderText(data)
  return text ? <Notice>{text}</Notice> : null
}

function Moves({ level, onClose, onChanged, onEdit }: { level: Level; onClose: () => void; onChanged: () => void; onEdit?: () => void }) {
  const { zone } = useSession()
  const { data, loading, error } = useLiveApi<{ id: string; at: string; kind: string; qty: number; note: string; by: string | null; receipt: string | null }[]>('/stock/moves' + query({ variantId: level.id, storeId: level.storeId }))
  const [adjust, setAdjust] = useState(false)
  const go = useNavigate()
  return (
    <Modal title={itemName(level)} width={680} onClose={onClose} footer={<><span className="grow muted">{level.store}: <b className="num" style={{ color: 'var(--ink)' }}>{qty(level.onHand)} {level.unit}</b> in stock</span>{level.epcs > 0 && <Btn icon={<Nfc size={17} />} onClick={() => go('/stock/rfid' + query({ view: 'tags', by: 'sku', q: level.sku }))}>{plural(level.epcs, 'EPC')}</Btn>}{onEdit && <Btn onClick={onEdit}>Open the item</Btn>}<Btn look="primary" onClick={() => setAdjust(true)}>Adjust stock</Btn></>}>
      <div style={{ margin: '0 -22px' }}><Table what={['change', 'changes']} rows={data} loading={loading} error={error} rowKey={(m) => m.id} empty="No movements yet." cols={[{ head: 'When', cell: (m) => dateTime(m.at, zone) }, { head: 'What', cell: (m) => <>{moveName[m.kind] ?? m.kind}<div className="sub">{m.receipt ?? m.note}</div></> }, { head: 'By', cell: (m) => m.by }, { head: 'Quantity', n: true, cell: (m) => (m.qty > 0 ? '+' : '') + qty(m.qty) }]} /></div>
      {adjust && <Adjust level={level} onClose={() => setAdjust(false)} onChanged={onChanged} />}
    </Modal>
  )
}

function Adjust({ level, onClose, onChanged }: { level: Level; onClose: () => void; onChanged: () => void }) {
  const [way, setWay] = useState<'out' | 'in'>('out')
  const [n, setN] = useState<number | null>(null)
  const [reason, setReason] = useState('Damaged')
  const say = useToast()
  const out = way === 'out' ? n ?? 0 : 0, short = out > level.onHand
  const gone = useLeaving(level.storeId, level.id, short ? 0 : out, level.onHand)
  return (
    <FormModal title="Adjust stock" width={560} onClose={onClose} disabled={!n || short || (way === 'out' && !gone.ready)} save={async () => { const r = await api<{ free: number }>('/stock/adjust', { body: { storeId: level.storeId, variantId: level.id, qty: way === 'in' ? n : -n!, reason, epcs: way === 'out' ? gone.epcs : [] } }); say('Stock adjusted.' + leftText(r.free)); onChanged() }}>
      <Seg label="Direction" value={way} onChange={(w) => { setWay(w); setReason(w === 'out' ? 'Damaged' : 'Found') }} options={[['out', 'Take away'], ['in', 'Add']]} />
      <Field label={`Quantity (${level.unit})`} help={`${qty(level.onHand)} in stock.`}><QtyBox autoFocus data-first value={n} onChange={setN} /></Field>
      {short && <Notice kind="bad">There are only {qty(level.onHand)} in this store.</Notice>}
      {gone.box}
      <Field label="Reason" help="Kept on record with your name."><input list="reasons" value={reason} onChange={(e) => setReason(e.target.value)} /></Field><datalist id="reasons">{(way === 'out' ? ['Damaged', 'Expired', 'Lost or stolen', 'Used in the shop'] : ['Found', 'Entered wrongly before']).map((r) => <option key={r} value={r} />)}</datalist>
    </FormModal>
  )
}

// ---------- reading tags ----------

/** What one antenna is for. `till` is the name of its till. */
export type Job = { number: number; purpose: string; tillId: string | null; till?: string | null; power: number }
type Reader = { id: string; name: string; storeId: string; purpose: string; tillId: string | null; active: boolean; lastSeenAt: string | null; address: string; antennas: string; power: number; siren: number; beep: number | null; model: string; jobs: Job[]; state: { kind: 'connecting' | 'on' | 'problem'; text: string; missing?: number[] | null; plugged?: number[] | null } | null }
/** The places in the shop where a reader can be asked for tags: one for a reader that does one thing, or one for each antenna. The gate and the trolleys are left out. */
export function placesToRead(readers: Pick<Reader, 'id' | 'name' | 'address' | 'jobs' | 'model'>[]) {
  return readers.flatMap((r) => {
    const one = new Set(r.jobs.map((j) => j.purpose + j.tillId)).size === 1
    const jobs = r.jobs.filter((j) => j.purpose !== 'door' && j.purpose !== 'trolley')
    const device = r.address ? ' (D2184B)' : r.model ? ` (${r.model})` : ''
    if (one) return jobs.slice(0, 1).map((j) => ({ key: r.id, id: r.id, antenna: null as number | null, power: j.power, label: r.name + device }))
    return jobs.map((j) => ({ key: `${r.id}/${j.number}`, id: r.id, antenna: j.number as number | null, power: j.power, label: `${r.name}, antenna ${j.number}: ${jobName(j)}` }))
  })
}

/** The choice "Handheld" in the list of readers. */
const BY_HAND = 'handheld'
/**
 * Reads tags with an attached reader. Nothing is read before someone presses Start, and it goes on until they press Stop.
 * With `onFrom`, the screen is told which reader it is: its id, or nothing for a handheld.
 * `onStart` is for a screen that forgets something when a new scan starts. The others go on with what they have.
 * `first` is the reader to begin with, for a screen that reads one item after another.
 */
export function TagReader({ storeId, onTags, onFrom, onStart, first }: { storeId: string; onTags: (epcs: string[]) => void; onFrom?: (from: string) => void; onStart?: () => void; first?: string }) {
  const { stores } = useSession()
  const { data: readers } = useApi<Reader[]>('/rfid/readers')
  const mine = placesToRead((readers ?? []).filter((r) => r.active && r.storeId === storeId))
  const away = mine.length ? [] : (readers ?? []).filter((r) => r.active && r.storeId !== storeId && placesToRead([r]).length)
  const [chosen, setChosen] = useState(first ?? '')
  // The one that was chosen, as long as it is there. Else the first, so a shop with one reader has nothing to choose.
  const place = chosen === BY_HAND ? undefined : mine.find((p) => p.key === chosen) ?? mine[0]
  const from = place?.key ?? ''
  const [text, setText] = useState('')
  const [bad, setBad] = useState('')
  const run = useTry()
  const file = useId()
  const send = useRef(onTags)
  send.current = onTags
  const tell = useRef(onFrom)
  tell.current = onFrom
  useEffect(() => tell.current?.(from), [from])
  // Each scan starts at nothing, so the same tags give the same number every time. Null before the first one.
  const [on, setOn] = useState(false)
  const [found, setFound] = useState<number | null>(null)
  const [trouble, setTrouble] = useState('')
  useEffect(() => {
    if (!on || !from) return
    let live = true, began: number | null = null
    const told = new Set<string>(), [id, antenna] = from.split('/')
    const look = async () => {
      try {
        const r = await api<{ at: number; reads: { epc: string }[]; state: { kind: string; text: string } | null }>(`/rfid/readers/${id}/reads` + query({ from: began, antenna }))
        if (!live) return
        began ??= r.at
        setTrouble(r.state && r.state.kind !== 'on' ? r.state.text : '')
        const fresh = r.reads.map((x) => x.epc).filter((e) => !told.has(e))
        if (fresh.length) {
          if (!told.size) beep() // once for the whole scan
          fresh.forEach((e) => told.add(e))
          setFound(told.size)
          send.current(fresh)
        }
      } catch { /* the next look may work */ }
      if (live) timer = setTimeout(look, 200)
    }
    let timer = setTimeout(look, 0)
    return () => { live = false; clearTimeout(timer) }
  }, [on, from])
  const start = () => { onStart?.(); setFound(0); setTrouble(''); setOn(true) }
  const choose = (key: string) => { setOn(false); setFound(null); setBad(''); setChosen(key) }
  const enter = (s: string) => {
    const parts = s.split(/[\s,;]+/).filter(Boolean)
    const good = parts.map(cleanEpc).filter((e): e is string => !!e)
    setBad(good.length < parts.length ? `${plural(parts.length - good.length, 'entry is', 'entries are')} not an RFID tag.` : '')
    if (good.length) onTags(good)
    setText('')
  }
  const upload = async (f: File) => {
    const epcs = epcsIn(await f.text())
    setBad(epcs.length ? '' : `There are no EPCs in ${f.name}. Save the list from the handheld as a CSV or text file.`)
    if (epcs.length) onTags(epcs)
  }
  const other = away.length > 0 && `“${away[0].name}” is at ${stores.find((s) => s.id === away[0].storeId)?.name ?? 'another store'}. To read with it, choose that store.`
  if (readers && !mine.length && !HANDHELD) return <Notice kind="warn">{other || 'No RFID reader is set up here. An admin adds one in Admin, RFID readers.'}</Notice>
  const byHand = HANDHELD && !!readers && !place
  return (
    <div className="stack tight">
      <div className="row wrap">
        {mine.length + (HANDHELD ? 1 : 0) > 1 ? <select className="input" style={{ width: 'auto' }} aria-label="Reader" value={place ? place.key : BY_HAND} onChange={(e) => choose(e.target.value)}>{mine.map((p) => <option key={p.key} value={p.key}>{p.label}</option>)}{HANDHELD && <option value={BY_HAND}>Handheld (Chainway C72 or any other)</option>}</select>
          : place && <span className="row strong"><Nfc size={18} aria-hidden />{place.label}</span>}
        {place && <>
          {on ? <Btn icon={<Square size={15} />} onClick={() => setOn(false)}>Stop</Btn> : <Btn look="primary" icon={<Play size={16} />} data-first={first !== undefined ? '' : undefined} onClick={start}>Start</Btn>}
          {on ? trouble ? <span className="row" role="status"><i className="lamp off" />{trouble}</span> : <span className="row"><i className="lamp on blink" /><span>Reading… <b className="num">{plural(found ?? 0, 'tag')}</b></span></span>
            : found === null ? <span className="muted">Press Start to read.</span>
            : <span className="row" role="status"><CircleCheck size={19} style={{ color: 'var(--green-ink)' }} aria-hidden /><span><b>Stopped.</b> <span className="num">{found ? plural(found, 'tag') : 'No tags'}</span> read.</span></span>}</>}
        {byHand && <><div className="search grow" style={{ minWidth: 255 }}><Nfc size={17} aria-hidden /><input className="input" autoFocus={first !== undefined} data-first={first !== undefined ? '' : undefined} aria-label="Tag" autoComplete="off" spellCheck={false} placeholder="Click here, then read the tags" value={text} onChange={(e) => setText(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); enter(text) } }} onPaste={(e) => { const t = e.clipboardData.getData('text'); if (/[\s,;]/.test(t.trim())) { e.preventDefault(); enter(t) } }} /></div>
          <label className="btn" htmlFor={file} title="A list of EPCs saved on the handheld, as a CSV or text file"><FileUp size={17} />Upload a file</label><input id={file} type="file" accept=".csv,.txt,text/csv,text/plain" className="sr" onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ''; if (f) void run(() => upload(f)) }} /></>}
      </div>
      {byHand && <span className="small muted">The file is a TXT or CSV with one EPC on each line, such as <span className="mono">E28011700000020AD0021001</span>.</span>}
      {byHand && other && <span className="small muted">{other}</span>}
      {bad && <span className="small" style={{ color: 'var(--red-ink)' }}>{bad}</span>}
    </div>
  )
}

// ---------- counts ----------

type CountRow = { id: string; name: string; status: string; storeId: string; startedAt: string; postedAt: string | null; items: number; counted: number; different: number; by: string }
const countStatus: Record<string, [string, '' | 'good' | 'info']> = { open: ['Counting', 'info'], posted: ['Finished', 'good'], cancelled: ['Cancelled', ''] }

function CountList() {
  const { store, stores, zone, today } = useSession()
  const go = useNavigate()
  const { data, loading, error } = useApi<CountRow[]>('/stock/counts' + query({ storeId: store }))
  const { data: categories } = useApi<Category[]>('/categories')
  const [start, setStart] = useState(false)
  const [storeId, setStoreId] = useOneStore()
  const [name, setName] = useState('')
  const [categoryId, setCategory] = useState('')
  return (
    <>
      <div className="page-head"><div><h1>Stock counts</h1><p>Count by barcode, by RFID or by hand. You can keep selling while you count.</p></div><Btn look="primary" icon={<Plus size={18} />} onClick={() => { setName(`Count ${day(today)}`); setStart(true) }}>Start a count</Btn></div>
      <section className="card"><Table what={['count', 'counts']} rows={data} loading={loading} error={error} rowKey={(c) => c.id} onRow={(c) => go('/stock/counts?id=' + c.id)} empty={<Empty icon={<ClipboardList size={34} strokeWidth={1.5} />}>No counts yet.</Empty>} cols={[
        { head: 'Count', cell: (c) => <><span className="strong">{c.name}</span>{stores.length > 1 && <div className="sub">{stores.find((s) => s.id === c.storeId)?.name}</div>}</> }, { head: 'Started', cell: (c) => <>{dateTime(c.startedAt, zone)}<div className="sub">{c.by}</div></> },
        { head: 'Counted', n: true, cell: (c) => `${c.counted} of ${c.items}` }, { head: 'Different', n: true, cell: (c) => c.different || '' }, { head: '', cell: (c) => <Tag kind={countStatus[c.status][1]}>{countStatus[c.status][0]}</Tag> }]} /></section>
      {start && <FormModal title="Start a count" action="Start" width={440} onClose={() => setStart(false)} disabled={!name.trim() || !storeId} save={async () => { const c = await api<{ id: string }>('/stock/counts', { body: { storeId, name, categoryId: categoryId || null } }); go('/stock/counts?id=' + c.id) }}>
        <Field label="Name"><input autoFocus data-first value={name} onChange={(e) => setName(e.target.value)} /></Field><StoreField value={storeId} onChange={setStoreId} />
        <Field label="What to count"><CategorySelect all="Everything" value={categoryId} onChange={setCategory} categories={categories} /></Field></FormModal>}
    </>
  )
}

type CountDetail = { id: string; name: string; status: string; storeId: string; startedAt: string; lines: { variantId: string; name: string; label: string; sku: string; barcode: string | null; unit: string; trackRfid: boolean; expected: number; counted: number | null; tags: number }[] }
function CountPage({ id }: { id: string }) {
  const go = useNavigate()
  const say = useToast()
  const run = useTry()
  const { data: c, error, loading, reload } = useApi<CountDetail>('/stock/counts/' + id)
  const [q, setQ] = useState('')
  const [scan, setScan] = useState('')
  const [only, setOnly] = useState<'all' | 'todo' | 'different'>('all')
  const [last, setLast] = useState('')
  const [finish, setFinish] = useState(false)
  const [cancel, setCancel] = useState(false)
  const [tagNote, setTagNote] = useState('')
  if (error) return <Notice kind="bad">{error}</Notice>
  if (!c) return <div className="loading" />
  const open = c.status === 'open'
  const set = async (variantId: string, counted: number) => { if (await run(() => api(`/stock/counts/${id}/lines`, { body: [{ variantId, counted }] }))) reload() }
  const add = async () => {
    const code = scan.trim().toUpperCase()
    setScan('')
    if (!code) return
    const l = c.lines.find((l) => l.barcode === code || l.sku === code)
    if (!l) { say(`${code} is not in this count.`, true); return }
    setLast(`${itemName(l)}: ${qty((l.counted ?? 0) + 1000)}`)
    await set(l.variantId, (l.counted ?? 0) + 1000)
  }
  const tags = async (epcs: string[]) => { await run(async () => {
    const r = await api<{ added: number; unknown: number; sold: number; elsewhere: number }>(`/stock/counts/${id}/tags`, { body: { epcs } })
    setTagNote([`${r.added} new`, r.unknown && `${r.unknown} unknown`, r.sold && `${r.sold} marked as sold`, r.elsewhere && `${r.elsewhere} from somewhere else`].filter(Boolean).join(', ')); reload() }) }
  const rows = best(c.lines, q, (l) => [l.name, l.sku, l.barcode], [(l) => [l.name, l.label]], (l) => [l.name, l.label, l.sku, l.barcode]).filter((l) => (only === 'all' || (only === 'todo' ? l.counted === null : l.counted !== null && l.counted !== l.expected)))
  const done = c.lines.filter((l) => l.counted !== null).length, different = c.lines.filter((l) => l.counted !== null && l.counted !== l.expected).length
  return (
    <>
      <div className="page-head"><div><Btn look="quiet" size="small" icon={<ArrowLeft size={16} />} onClick={() => go('/stock/counts')} style={{ marginLeft: -10 }}>All counts</Btn><h1>{c.name}</h1><p>{done} of {c.lines.length} counted, {different} different</p></div>
        {open ? <div className="row"><Btn onClick={() => setCancel(true)}>Cancel count</Btn><Btn look="primary" disabled={done === 0} onClick={() => setFinish(true)}>Finish count</Btn></div> : <Tag kind={countStatus[c.status][1]}>{countStatus[c.status][0]}</Tag>}</div>
      {open && <div className="card pad grid2" style={{ gap: 22 }}>
        <div className="stack tight"><h3>Scan barcodes</h3><form onSubmit={(e) => { e.preventDefault(); void add() }}><div className="search"><ScanBarcode size={18} aria-hidden /><input className="input" autoFocus data-first autoComplete="off" aria-label="Scan a barcode" placeholder="Each scan adds one" value={scan} onChange={(e) => setScan(e.target.value)} /></div></form><span className="small muted">{last || 'Or type a number into the list below.'}</span></div>
        {c.lines.some((l) => l.trackRfid) && <div className="stack tight"><h3>Read RFID tags</h3><TagReader storeId={c.storeId} onTags={tags} /><span className="small muted">{tagNote || 'Reading a tag twice counts it once.'}</span></div>}
      </div>}
      <div className="filters"><SearchBox value={q} onChange={setQ} placeholder="Find in this count" /><Seg label="Show" value={only} onChange={setOnly} options={[['all', 'All'], ['todo', 'Not counted'], ['different', 'Different']]} /></div>
      <section className="card"><Table what={['item', 'items']} about={q + only} rows={rows} loading={loading} rowKey={(l) => l.variantId} empty="Nothing to show." cols={[
        { head: 'Item', cell: (l) => <><span className="strong">{itemName(l)}</span><div className="sub">{l.sku}{l.tags > 0 && `, ${plural(l.tags, 'tag')} read`}</div></> },
        { head: 'Counted', n: true, cell: (l) => (open ? <CountBox key={l.variantId + l.counted} value={l.counted} name={itemName(l)} onSave={(n) => set(l.variantId, n)} /> : l.counted === null ? '' : qty(l.counted)) },
        { head: 'Expected', n: true, cell: (l) => (l.counted === null ? <span className="muted">Hidden</span> : qty(l.expected)) },
        { head: 'Difference', n: true, cell: (l) => (l.counted === null || l.counted === l.expected ? '' : <b style={{ color: l.counted < l.expected ? 'var(--red-ink)' : 'var(--amber-ink)' }}>{l.counted > l.expected && '+'}{qty(l.counted - l.expected)}</b>) }]} /></section>
      {finish && <Confirm title="Finish this count?" action="Finish count" look="primary" onClose={() => setFinish(false)} onYes={async () => { const r = await api<{ changed: number }>(`/stock/counts/${id}/post`, { method: 'POST' }); say(`Count finished. ${plural(r.changed, 'stock level')} changed.`); reload() }}><p>{plural(different, 'item')} will change to what you counted. {c.lines.length - done > 0 && `${plural(c.lines.length - done, 'item')} not counted will stay as they are.`} Sales made during the count are allowed for.</p></Confirm>}
      {cancel && <Confirm title="Cancel this count?" action="Cancel count" onClose={() => setCancel(false)} onYes={async () => { await api(`/stock/counts/${id}/cancel`, { method: 'POST' }); reload() }}><p>Stock levels will not change.</p></Confirm>}
    </>
  )
}
function CountBox({ value, name, onSave }: { value: number | null; name: string; onSave: (n: number) => void }) {
  const [n, setN] = useState(value)
  const save = () => { if (n !== null && n !== value) onSave(n) }
  return <QtyBox aria-label={`Counted ${name}`} value={n} onChange={setN} onBlur={save} onKeyDown={(e) => { if (e.key === 'Enter') e.currentTarget.blur() }} style={{ width: 92, textAlign: 'right' }} />
}

// ---------- transfers ----------

type Transfer = { id: string; number: number; status: string; sentAt: string; receivedAt: string | null; fromStoreId: string; toStoreId: string; from: string; to: string; lines: { id: string; qty: number; receivedQty: number | null; name: string }[] }
export function Transfers() {
  const { zone } = useSession()
  const { data, loading, error, reload } = useApi<Transfer[]>('/stock/transfers')
  const { data: all } = useApi<{ id: string; name: string }[]>('/stock/transfer-stores')
  const many = (all?.length ?? 2) > 1
  const [make, setMake] = useState(false)
  const [open, setOpen] = useState<Transfer | null>(null)
  return (
    <>
      <div className="page-head"><div><h1>Transfers</h1><p>Moving stock from one store to another.</p></div><Btn look="primary" icon={<Plus size={18} />} disabled={!many} onClick={() => setMake(true)}>New transfer</Btn></div>
      <section className="card"><Table what={['transfer', 'transfers']} rows={data} loading={loading} error={error} rowKey={(t) => t.id} onRow={setOpen} empty={<Empty icon={<ArrowLeftRight size={34} strokeWidth={1.5} />}>{!many ? 'You need at least two stores to transfer stock.' : 'No transfers yet.'}</Empty>} cols={[
        { head: 'Number', cell: (t) => <b>{t.number}</b> }, { head: 'From', cell: (t) => t.from }, { head: 'To', cell: (t) => t.to }, { head: 'Sent', cell: (t) => dateTime(t.sentAt, zone) }, { head: 'Items', n: true, cell: (t) => t.lines.length },
        { head: '', cell: (t) => (t.status === 'sent' ? <Tag kind="info">On the way</Tag> : <Tag kind="good">Received</Tag>) }]} /></section>
      {make && <NewTransfer stores={all ?? []} onClose={() => setMake(false)} onDone={reload} />}
      {open && <TransferDetail t={open} onClose={() => setOpen(null)} onDone={reload} />}
    </>
  )
}
type Sending = { id: string; name: string; onHand: number; qty: number | null; epcs: string[]; tagged: boolean }
function NewTransfer({ stores, onClose, onDone }: { stores: { id: string; name: string }[]; onClose: () => void; onDone: () => void }) {
  const [from, setFrom] = useOneStore()
  const [to, setTo] = useState('')
  const [lines, setLines] = useState<Sending[]>([])
  const [note, setNote] = useState('')
  const say = useToast()
  // Reading tags builds the list: each tag adds its own item.
  const read = async (epcs: string[]) => {
    const found = await Promise.all(epcs.slice(0, 200).map((q) => api<{ rows: { epc: string; status: string; variantId: string; name: string; label: string }[] }>('/rfid/tags' + query({ storeId: from, q })).then((r) => r.rows.find((x) => x.epc === q && (x.status === 'in-stock' || x.status === 'missing')), () => undefined)))
    const good = found.filter((x) => !!x)
    setNote(good.length < epcs.length ? `${plural(epcs.length - good.length, 'tag is', 'tags are')} not in stock at this store.` : '')
    setLines((now) => good.reduce((list, t) => {
      if (list.some((l) => l.epcs.includes(t.epc))) return list
      const have = list.find((l) => l.id === t.variantId)
      if (!have) return [...list, { id: t.variantId, name: itemName(t), onHand: -1, qty: 1000, epcs: [t.epc], tagged: true }]
      const tags = [...have.epcs, t.epc]
      return list.map((l) => (l === have ? { ...l, epcs: tags, qty: Math.max(l.qty ?? 0, tags.length * 1000) } : l))
    }, now))
  }
  return (
    <FormModal title="New transfer" action="Send" width={640} onClose={onClose} disabled={!from || !to || from === to || !lines.length || lines.some((l) => !l.qty)} save={async () => { const r = await api<{ number: number }>('/stock/transfers', { body: { fromStoreId: from, toStoreId: to, lines: lines.map((l) => ({ variantId: l.id, qty: l.qty, epcs: l.epcs })) } }); say(`Transfer ${r.number} sent`); onDone() }}>
      <div className="grid2"><StoreField label="From" value={from} onChange={(s) => { setFrom(s); setLines([]) }} /><Field label="To"><select value={to} onChange={(e) => setTo(e.target.value)}><option value="">Choose a store</option>{stores.filter((s) => s.id !== from).map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}</select></Field></div>
      <ItemPicker storeId={from} onPick={(item) => { if (!lines.some((l) => l.id === item.id)) setLines([...lines, { id: item.id, name: itemName(item), onHand: item.onHand, qty: 1000, epcs: [], tagged: item.trackRfid }]) }} />
      {from && <TagReader storeId={from} onTags={(e) => void read(e)} />}
      {note && <Notice kind="warn">{note}</Notice>}
      {lines.map((l) => <div key={l.id} className="row"><div className="grow"><div className="clip">{l.name}</div><div className="small muted">{[l.onHand >= 0 && `${qty(l.onHand)} in stock`, l.tagged && `${plural(l.epcs.length, 'tag')} read`].filter(Boolean).join(', ')}</div></div><div style={{ width: 92 }}><QtyBox aria-label={`How many ${l.name}`} value={l.qty} onChange={(n) => setLines(lines.map((x) => (x === l ? { ...x, qty: n } : x)))} /></div><Btn look="quiet" size="small" square aria-label="Remove" icon={<Trash2 size={16} />} onClick={() => setLines(lines.filter((x) => x !== l))} /></div>)}
    </FormModal>
  )
}
function TransferDetail({ t, onClose, onDone }: { t: Transfer; onClose: () => void; onDone: () => void }) {
  const { me } = useSession()
  const [got, setGot] = useState<Record<string, number | null>>(() => Object.fromEntries(t.lines.map((l) => [l.id, l.qty])))
  const say = useToast()
  const mine = t.status === 'sent' && (!me.storeId || me.storeId === t.toStoreId)
  const body = t.lines.map((l) => <div key={l.id} className="row between"><span className="grow">{l.name}<br /><span className="small muted">{qty(l.qty)} sent</span></span>{mine ? <div style={{ width: 92 }}><QtyBox aria-label={`${l.name} received`} value={got[l.id]} onChange={(n) => setGot({ ...got, [l.id]: n })} /></div> : <span className="num">{l.receivedQty === null ? '' : `${qty(l.receivedQty)} received`}</span>}</div>)
  if (!mine) return <Modal title={`Transfer ${t.number}`} width={520} onClose={onClose}><div className="stack">{body}</div></Modal>
  return <FormModal title={`Receive transfer ${t.number}`} action="Receive" width={520} onClose={onClose} disabled={Object.values(got).some((n) => n === null)} save={async () => { await api(`/stock/transfers/${t.id}/receive`, { body: got }); say('Transfer received'); onDone() }}><p className="muted">Count what arrived at {t.to}. Anything missing is kept on record.</p>{body}</FormModal>
}

// ---------- RFID ----------

type View = 'overview' | 'tags' | 'alerts'
export const statusTag = (s: string) => <Tag kind={s === 'in-stock' ? 'good' : s === 'missing' ? 'warn' : s === 'retired' ? '' : 'info'}>{{ 'in-stock': 'In stock', sold: 'Sold', missing: 'Missing', retired: 'Retired', 'in-transit': 'On the way' }[s] ?? s}</Tag>
const purpose: Record<string, string> = { till: 'At a till', stock: 'Stock desk (admin)', shelf: 'Shelf', trolley: 'Trolley', door: 'Gate alarm' }
const purposeHelp: Record<string, string> = {
  till: 'A till puts what its antenna reads into the cart of the cashier who is signed in there.', stock: 'The stock desk is for adding new stock and for counting.', shelf: 'A shelf is watched. A piece that is taken gets flag 0, and flag 1 again when it is put back.',
  trolley: 'Every piece read in a trolley gets flag 0: a customer has picked it.', door: 'At the gate, a piece with flag 1 or 0 is not paid for and starts the alarm. Flag 2 is paid and goes out in silence. Keep this antenna away from the counters.',
}
/** "LHR till 1", or the place that is not a till. */
export const jobName = (j: Pick<Job, 'purpose' | 'till'>) => (j.purpose === 'till' ? j.till ?? 'A till' : purpose[j.purpose])
/** Where one piece is in the shop: 1 on the shelf, 0 picked by a customer, 2 sold and paid. */
export const flagTag = (flag: number | null) => flag !== null && <Tag kind={flag === 1 ? 'good' : flag === 0 ? 'warn' : 'info'}><b className="num">{flag}</b>{['Picked', 'On the shelf', 'Sold'][flag]}</Tag>

export function Rfid() {
  const [params, setParams] = useSearchParams()
  const view = (params.get('view') ?? 'overview') as View
  const { can } = useSession()
  const [link, setLink] = useState<'add' | 'link' | 'look' | null>(null)
  const [tick, setTick] = useState(0)
  return (
    <>
      <div className="page-head"><div><h1>RFID</h1><p>Each piece has its own EPC. Flag 1 is on the shelf, 0 is picked by a customer, 2 is sold and paid.</p></div><div className="row wrap"><Btn icon={<Search size={17} />} onClick={() => setLink('look')}>Check tags</Btn>{can('rfid') && <><Btn onClick={() => setLink('link')}>Link tags to stock you have</Btn>{can('stock') && <Btn look="primary" icon={<Nfc size={18} />} onClick={() => setLink('add')}>Add stock with tags</Btn>}</>}</div></div>
      <div><Seg label="RFID section" value={view} onChange={(v) => setParams(v === 'overview' ? {} : { view: v })} options={[['overview', 'Overview'], ['tags', 'EPC list'], ['alerts', 'Door alarms']]} /></div>
      <div key={tick + (params.get('flag') ?? '')} className="stack wide">{view === 'tags' ? <TagList /> : view === 'alerts' ? <Alerts /> : <Overview />}</div>
      {link === 'look' && <CheckTags onClose={() => setLink(null)} />}
      {(link === 'add' || link === 'link') && <LinkDialog add={link === 'add'} onClose={() => { setLink(null); setTick(tick + 1) }} />}
    </>
  )
}

type Gap = { storeId: string; variantId: string; sku: string; name: string; label: string; onHand: number; tagged: number }
function Overview() {
  const { store, stores, can } = useSession()
  const run = useTry()
  const [given, setGiven] = useState<{ name: string; epcs: string[]; left: number } | null>(null)
  const give = (g: Gap) => run(async () => { const r = await api<{ epcs: string[]; left: number }>('/rfid/give', { body: { variantId: g.variantId, storeId: g.storeId } }); setGiven({ name: itemName(g), ...r }); reload() })
  const { data, loading, error, reload } = useLiveApi<{ counts: { status: string; count: number }[]; flags: { flag: number; count: number }[]; gaps: Gap[] }>('/rfid/summary' + query({ storeId: store }))
  const n = (s: string) => data?.counts.find((c) => c.status === s)?.count ?? 0
  const flag = (f: number) => (data ? count(data.flags.find((x) => x.flag === f)?.count ?? 0) : '…')
  return (
    <>
      <div className="tiles">
        <Tile icon={<b className="num">1</b>} tone="green" to="/stock/rfid?view=tags&flag=1" label="On the shelf" value={flag(1)} note="Ready to sell" />
        <Tile icon={<b className="num">0</b>} tone="amber" to="/stock/rfid?view=tags&flag=0" label="Picked by a customer" value={flag(0)} note="In a trolley or a cart, not paid yet" />
        <Tile icon={<b className="num">2</b>} tone="blue" to="/stock/rfid?view=tags&flag=2" label="Sold" value={flag(2)} note="Paid, with a receipt" />
        <Tile icon={<CircleHelp size={20} />} tone="red" to="/stock/rfid?view=tags&flag=missing" label="Missing" value={data ? count(n('missing')) : '…'} note="Not found at the last count" /></div>
      <section className="card"><header><h2>EPCs and stock do not match</h2></header><div style={{ marginTop: 8 }}><Table what={['item', 'items']} rows={data?.gaps} loading={loading} error={error} rowKey={(g) => g.storeId + g.variantId} empty={<Empty icon={<Boxes size={34} strokeWidth={1.5} />}>Every item with EPCs has as many EPCs as stock.</Empty>} cols={[
        { head: 'Item', cell: (g) => <><span className="strong">{itemName(g)}</span><div className="sub">{g.sku}{stores.length > 1 && `, ${stores.find((s) => s.id === g.storeId)?.name}`}</div></> }, { head: 'In stock', n: true, cell: (g) => qty(g.onHand) }, { head: 'EPCs', n: true, cell: (g) => qty(g.tagged) },
        { head: '', cell: (g) => (g.onHand < 0 ? <span className="muted">{qty(-g.onHand)} more sold than entered. Count this item.</span> : g.tagged < g.onHand ? <span className="muted">{qty(g.onHand - g.tagged)} without an EPC</span> : <span className="muted">{qty(g.tagged - g.onHand)} too many EPCs</span>) },
        ...(can('stock') || can('rfid') ? [{ head: '', n: true, cell: (g: Gap) => g.onHand - g.tagged >= 1000 && <Btn size="small" onClick={() => void give(g)}>Give EPCs</Btn> }] : [])]} /></div></section>
      {given && <PiecesDone title="EPCs given" text={`${given.name}: ${plural(given.epcs.length, 'EPC')} given to pieces already in stock.${given.left > 0 ? ` ${count(given.left)} still to do, ${count(MOST)} at a time.` : ''}`} epcs={given.epcs} onClose={() => setGiven(null)} />}
    </>
  )
}

type TagRow = { barcode: string | null; supplier: string | null; flag: number | null; pickedAt: string | null; expires: string | null; serial: string; dept: string | null; made: boolean; epc: string; status: string; storeId: string; name: string; label: string; sku: string; lastSeenAt: string | null; receipt: string | null }
const here = (t: { status: string }) => t.status === 'in-stock' || t.status === 'missing'
function TagList() {
  const { store, zone, can, today } = useSession()
  const run = useTry()
  const [params] = useSearchParams()
  const [{ q, by }, find] = useState<{ q: string; by: By }>(() => ({ q: params.get('q') ?? '', by: (params.get('by') ?? '') as By }))
  const [show, setShow] = useState(params.get('flag') ?? '')
  const [page, setPage] = useState(0)
  const asked = { storeId: store, q, by, ...(/^[012]$/.test(show) ? { flag: show } : { status: show }) }
  const { data, loading, error, reload } = useLiveApi<{ total: number; rows: TagRow[] }>('/rfid/tags' + query({ ...asked, page, size: PAGE }))
  const { data: categories } = useApi<Category[]>('/categories')
  const [edit, setEdit] = useState<TagRow | null>(null)
  const [what, setWhat] = useState<'epc' | 'status'>('epc')
  const [real, setReal] = useState('')
  const [to, setTo] = useState('retired')
  return (
    <>
      <div className="filters"><FindBox q={q} by={by} onFind={(q, by) => { find({ q, by }); setPage(0) }} /><Seg label="Flag" value={show} onChange={(s) => { setShow(s); setPage(0) }} options={[['', 'All'], ['1', '1 On the shelf'], ['0', '0 Picked'], ['2', '2 Sold'], ['missing', 'Missing'], ['retired', 'Retired']]} /><span className="grow" />{show === '0' && !!data?.total && <Btn icon={<Undo2 size={17} />} title="For what customers put back or left in a trolley. What is in a till's cart stays as it is." onClick={() => void run(async () => { await api('/rfid/shelf', { body: { storeId: store || null } }); reload() }, 'They are on the shelf again, flag 1')}>All are back on the shelf</Btn>}<a className="btn" href={'/api/rfid/tags.csv' + query(asked)} download><Download size={17} />Download the list</a></div>
      <section className="card"><Table rows={data?.rows} loading={loading} error={error} rowKey={(t) => t.epc} onRow={can('rfid') ? (t) => { setEdit(t); setReal(''); setWhat(here(t) ? 'epc' : 'status'); setTo(t.status === 'sold' ? 'retired' : t.flag === 1 ? 'picked' : 'in-stock') } : undefined} empty={q ? `Nothing matches “${q}”.` : 'No EPCs yet. Add stock, and each piece gets one.'} cols={colsBy<TagRow>([
        { head: 'EPC', by: 'epc', cell: (t) => <><span className="mono">{t.epc}</span>{t.serial && <div className="sub">Serial no. {t.serial}</div>}</> }, { head: 'SKU', by: 'sku', cell: (t) => <span className="mono">{t.sku}</span> }, { head: 'Barcode', by: 'barcode', only: true, cell: (t) => <span className="mono">{t.barcode}</span> }, { head: 'Supplier', by: 'supplier', only: true, cell: (t) => t.supplier }, { head: 'Description', by: 'name', cell: (t) => itemName(t) }, { head: 'Department', by: 'dept', cell: (t) => t.dept && <CategoryTag name={t.dept} categories={categories} /> }, { head: 'Expires', cell: (t) => t.expires && <span style={{ whiteSpace: 'nowrap', color: t.expires < today ? 'var(--red-ink)' : undefined }}>{day(t.expires)}</span> }, { head: 'Last seen', cell: (t) => (t.lastSeenAt ? dateTime(t.lastSeenAt, zone) : t.made && here(t) ? <MadeTag /> : '') }, { head: 'Flag', cell: (t) => <>{flagTag(t.flag) || statusTag(t.status)}{t.receipt && <div className="sub">{t.receipt}</div>}{t.flag === 0 && t.pickedAt && <div className="sub">{ago(t.pickedAt)}</div>}</> }], by)} />
        {data && <Pager page={page} total={data.total} what={['EPC', 'EPCs']} onPage={setPage} />}</section>
      {edit && <FormModal title="Change this piece" width={480} disabled={what === 'epc' && !cleanEpc(real)} onClose={() => setEdit(null)} save={async () => { if (what === 'epc') await api('/rfid/retag', { body: { epc: edit.epc, to: real } }); else await api('/rfid/status', { body: { epcs: [edit.epc], status: to } }); reload() }}>
        <div><div className="strong">{itemName(edit)}</div><div className="mono muted">{edit.epc}</div>{edit.serial && <div className="small muted">Serial no. {edit.serial}</div>}</div>
        {here(edit) && <Seg label="What to change" value={what} onChange={setWhat} options={[['epc', 'Its EPC'], ['status', 'Its flag']]} />}
        {what === 'epc' ? <Field label="EPC of the real tag" help="Read the tag that is on the piece. Its EPC takes the place of the one above."><input className="input mono" autoFocus data-first autoComplete="off" spellCheck={false} value={real} onChange={(e) => setReal(e.target.value.toUpperCase())} /></Field> :
        <Field label="Flag" help={edit.status === 'sold' ? 'A sold piece comes back through a return at the till. Retire the tag if you use it again on something else.' : 'Readers change it by themselves. Retire a tag that is torn off or broken. It can then be linked again.'}><select value={to} onChange={(e) => setTo(e.target.value)}>{edit.status !== 'sold' && <><option value="in-stock">1 On the shelf</option><option value="picked">0 Picked by a customer</option><option value="missing">Missing</option></>}<option value="retired">Retired</option></select></Field>}</FormModal>}
    </>
  )
}

/** How a reader reaches us. A D2184B is asked by the server over its cable; other readers send what they read by themselves. */
const ways = { net: 'D2184B, by network cable', com: 'D2184B, by serial cable', u300: 'Chainway U300', self: 'Another reader that sends by itself' } as const
type Way = keyof typeof ways
const wayOf = (r: { address?: string; model?: string }): Way => (!r.address ? (r.model?.startsWith('U300') ? 'u300' : 'self') : /^com/i.test(r.address) ? 'com' : 'net')
const cabled = (w: Way) => w === 'net' || w === 'com'
/** How many antennas can be plugged in. A D2184B has 4, a U300 has 4 or 8. */
const sockets = (w: Way, model?: string) => (cabled(w) || model === 'U300-4' ? 4 : 8)

/** When the reader itself beeps. */
const beeps: [number | null, string][] = [[0, 'Off'], [2, 'For every tag, all the time'], [1, 'After every round, all the time'], [null, 'As the reader is set now']]
/** The two ports of a D2184B that can switch something. 34 is both, such as a lamp on one and a siren on the other. */
const sirens: [number, string][] = [[34, 'Ports 3 and 4 together, light and siren'], [3, 'Only port 3 (GPIO3)'], [4, 'Only port 4 (GPIO4)'], [0, 'None, only on the screens']]
export const sirenText = (siren: number) => (siren === 34 ? 'Alarm on ports 3 and 4' : siren ? `Alarm on port ${siren} (GPIO${siren})` : 'Alarm on the screens only')
/** Whether an antenna is plugged into this socket, as the reader measured it. Null when nobody knows. */
export const pluggedIn = (r: Pick<Reader, 'state'> | undefined, socket: number) => (r?.state?.plugged ? r.state.plugged.includes(socket) : r?.state?.missing?.includes(socket) ? false : null)

/** Whether a reader is connected, in words. One that sends by itself can only be judged by what came from it. */
export function lifeOf(r: Pick<Reader, 'active' | 'address' | 'state' | 'lastSeenAt'>, now = Date.now()): { kind: 'good' | 'bad' | 'warn' | ''; text: string; note: string } | null {
  if (!r.active) return null
  if (r.address) return r.state?.kind === 'on' ? { kind: 'good', text: 'Connected', note: r.state.text.replace(/^Connected\. /, '') } : r.state?.kind === 'problem' ? { kind: 'bad', text: 'Not connected', note: r.state.text } : { kind: '', text: 'Connecting…', note: '' }
  if (!r.lastSeenAt) return { kind: 'bad', text: 'Not connected yet', note: 'Nothing has come from this device. It needs its key and a program that sends what it reads.' }
  if (now - Date.parse(r.lastSeenAt) < 2 * 60_000) return { kind: 'good', text: 'Connected', note: 'It is sending tags.' }
  return { kind: 'warn', text: 'Nothing now', note: 'It sends only when it reads a tag. Hold a tag before it to check.' }
}

type Device = Pick<Reader, 'id' | 'name' | 'active' | 'address' | 'model' | 'jobs'>
/** Every antenna socket of the readers that are on. Of an unknown make only the antennas in use are known. */
export function socketsOf(readers: Device[]) {
  const devices = readers.filter((r) => r.active).map((r) => { const way = wayOf(r)
    const all = way === 'self' ? r.jobs.map((j) => j.number) : Array.from({ length: sockets(way, r.model) }, (_, i) => i + 1)
    return { r, sockets: all.map((number) => ({ number, job: r.jobs.find((j) => j.number === number) })) } })
  const all = devices.reduce((n, d) => n + d.sockets.length, 0), used = devices.reduce((n, d) => n + d.sockets.filter((s) => s.job).length, 0)
  return { devices, all, used, free: all - used }
}
/** The address for one more D2184B: the one it has when it is new, or the next one nobody has. */
export function nextAddress(taken: string[]) {
  const [, net, from, port] = /^(.*\.)(\d+):(\d+)$/.exec(FACTORY)!
  const numbers = [...Array.from({ length: 255 - Number(from) }, (_, i) => Number(from) + i), ...Array.from({ length: Number(from) - 2 }, (_, i) => Number(from) - 1 - i)]
  const free = numbers.find((n) => !taken.includes(`${net}${n}:${port}`))
  return free ? `${net}${free}:${port}` : FACTORY
}
/** A name nobody has yet: "Shared reader", then "Shared reader 2". */
export function freeName(name: string, taken: string[]) {
  for (let n = 1; ; n++) { const x = n === 1 ? name : `${name} ${n}`; if (!taken.includes(x)) return x }
}
/** Every power a D2184B can be set to, in dBm. */
export const POWERS = Array.from({ length: 31 }, (_, i) => 3 + i)
export const rangeName = (dbm: number) => `${dbm} dBm`
const FACTORY = '192.168.0.178:4001' // the address a D2184B has when it is new
/** The device itself and how it is set. The reader does not tell its model. The shop has the D2184B, so that is the name shown. */
export function deviceOf(r: Pick<Reader, 'address' | 'antennas' | 'power'> & { model?: string; jobs?: Job[] }): [string, string] {
  const way = wayOf(r)
  const used = (r.antennas || '1').split(',')
  const which = `${used.length > 1 ? 'antennas' : 'antenna'} ${used.join(', ')}`
  if (!cabled(way)) return [way === 'u300' ? 'U300' : 'Another make of reader', used.length > 1 ? `Set up with a key, ${which}` : 'Set up with a key']
  const same = !r.jobs || r.jobs.every((j) => j.power === r.power)
  return ['D2184B', [way === 'net' ? 'Network cable' : 'Serial cable', which, r.power && same ? `range ${rangeName(r.power)}` : ''].filter(Boolean).join(', ')]
}
/** The names readers get by themselves. One of these follows when the reader is moved to another place. */
const placeName: Record<string, string> = { stock: 'Stock reader', shelf: 'Shelf reader', trolley: 'Trolley reader', door: 'Gate reader' }
const sharedName = 'Shared reader'
/** The range an antenna starts with: a counter must not read its neighbour, a gate must see the whole doorway. */
export const startPower = (purpose: string) => (purpose === 'till' ? 20 : purpose === 'door' ? 33 : 26)

/** Gives one antenna a place, or none. An antenna without a range of its own gets one as soon as another has, because the reader would mix them up. */
export function place(jobs: Job[], number: number, to: string, cable: boolean): Job[] {
  const others = jobs.filter((j) => j.number !== number), old = jobs.find((j) => j.number === number)
  if (!to) return others
  const [purpose, tillId = null] = to.split(':')
  const next = [...others, { number, purpose, tillId, power: !cable ? 0 : old && old.purpose === purpose ? old.power : startPower(purpose) }].sort((a, b) => a.number - b.number)
  return ranged(next)
}
/** Either every antenna has a range, or none. */
export const ranged = (jobs: Job[]) => (jobs.some((j) => j.power) ? jobs.map((j) => ({ ...j, power: j.power || startPower(j.purpose) })) : jobs)

type TillName = { id: string; name: string; storeId: string; openShift?: string | null }
/** One reader serves one store. The tills of the others are named too, so nobody looks for them in vain. */
export const tillsElsewhere = (tills: TillName[], stores: { id: string; name: string }[], here?: string) =>
  stores.filter((s) => s.id !== here).map((s) => ({ store: s.name, tills: tills.filter((t) => t.storeId === s.id).map((t) => t.name).join(', ') })).filter((s) => s.tills)
/** Antenna by antenna: whose counter it is, and how far it reads. */
function Antennas({ jobs, count, cable, tills, others, off, onChange }: { jobs: Job[]; count: number; cable: boolean; tills: TillName[]; others: { store: string; tills: string }[]; off: number[]; onChange: (j: Job[]) => void }) {
  return (
    <fieldset className="group"><legend>Antennas</legend><div className="antennas">
      {Array.from({ length: count }, (_, i) => i + 1).map((n) => { const j = jobs.find((x) => x.number === n)
        return (
          <div key={n} className="antenna"><b className="num">{n}</b>
            <select className="input" aria-label={`Antenna ${n}`} value={j ? (j.purpose === 'till' ? `till:${j.tillId ?? ''}` : j.purpose) : ''} onChange={(e) => onChange(place(jobs, n, e.target.value, cable))}>
              <option value="">Not used</option>{j?.purpose === 'till' && !tills.some((t) => t.id === j.tillId) && <option value={`till:${j.tillId ?? ''}`}>Choose a till</option>}
              {tills.length > 0 && <optgroup label="Counters">{tills.map((t) => <option key={t.id} value={'till:' + t.id}>{t.name}</option>)}</optgroup>}
              {others.map((o) => <optgroup key={o.store} label={`For these, change Store to ${o.store}`}><option disabled>{o.tills}</option></optgroup>)}
              <optgroup label="Other places">{Object.entries(purpose).filter(([k]) => k !== 'till' && (k !== 'shelf' || cable)).map(([k, t]) => <option key={k} value={k}>{t}</option>)}</optgroup></select>
            {cable && j && <select className="input" aria-label={`Range of antenna ${n}`} value={j.power} onChange={(e) => onChange(ranged(jobs.map((x) => (x.number === n ? { ...x, power: Number(e.target.value) } : x))))}>{j.power === 0 && <option value={0}>As the reader is set</option>}{POWERS.map((p) => <option key={p} value={p}>{rangeName(p)}</option>)}</select>}
            {off.includes(n) && j && <span className="small" style={{ color: 'var(--red-ink)' }}>Nothing is plugged into this port.</span>}</div>) })}
    </div>{cable && jobs.length > 0 && <p className="small muted">Range: 3 to 33 dBm. More reads from further away. A counter usually has 20.</p>}{[...new Set(jobs.map((j) => j.purpose))].map((p) => <p key={p} className="small muted">{purposeHelp[p]}</p>)}</fieldset>
  )
}

/** The line to one D2184B: its address, and a button that tries it. */
function Connection({ r, way, taken, put, onFound }: { r: Partial<Reader>; way: Way; taken: string[]; put: (p: Partial<Reader & { way: Way }>) => void; onFound: (sockets: number[] | null) => void }) {
  const [answer, setAnswer0] = useState<{ ok: boolean; text: string; antennas?: number[] | null } | null>(null)
  const setAnswer = (a: typeof answer) => { setAnswer0(a); onFound(a?.antennas ?? null) }
  const run = useTry()
  const choose = (w: Way) => { setAnswer(null); const jobs = (r.jobs ?? []).filter((j) => j.number <= sockets(w) && (cabled(w) || j.purpose !== 'shelf')); put({ way: w, address: w === 'net' ? nextAddress(taken) : w === 'com' ? 'COM3' : '', model: w === 'u300' ? 'U300' : '', jobs: cabled(w) ? jobs.map((j) => ({ ...j, power: j.power || startPower(j.purpose) })) : jobs.map((j) => ({ ...j, power: 0 })) }) }
  return (
    <fieldset className="group"><legend>Connection</legend><div className="stack">
      <Field label="Reader"><select value={way} onChange={(e) => choose(e.target.value as Way)}>{Object.entries(ways).map(([k, t]) => <option key={k} value={k}>{t}</option>)}</select></Field>
      {way === 'u300' && <Field label="Antennas on this U300"><select value={r.model} onChange={(e) => put({ model: e.target.value, jobs: (r.jobs ?? []).filter((j) => j.number <= sockets(way, e.target.value)) })}><option value="U300">8 antennas</option><option value="U300-4">4 antennas</option></select></Field>}
      {!cabled(way) ? <p className="small muted">{way === 'u300' ? 'This system does not read a U300 over the cable yet. A program on the U300 must send what it reads. You get the key for it when you save.' : 'The reader must send what it reads. You get the key for it when you save.'}</p> : <>
        {way === 'net' && !r.id && taken.length > 0 && <Notice kind="info">Two readers cannot have the same address, and a new D2184B always has {FACTORY.split(':')[0]}. Plug in only the new one, open http://{FACTORY.split(':')[0]} in the browser and change its IP address, for example to the one below. Then switch it off and on.</Notice>}
        <Field label={way === 'net' ? 'Address' : 'Serial port'} help={way === 'net' ? `A new reader has ${FACTORY}. This computer must be on the same network.` : 'In Windows, Device Manager shows it under Ports.'}>
          <input className="mono" autoComplete="off" spellCheck={false} value={r.address ?? ''} onChange={(e) => { put({ address: e.target.value.trim() }); setAnswer(null) }} /></Field>
        <div><Btn icon={<PlugZap size={17} />} disabled={!r.address} onClick={() => run(async () => { setAnswer(null); setAnswer(await api('/rfid/readers/test', { body: { address: r.address }, timeout: 40000 })) })}>Test the connection</Btn></div>
        {answer && <Notice kind={answer.ok ? 'good' : 'bad'}>{answer.text}</Notice>}</>}
    </div></fieldset>
  )
}

/** What stops when this reader goes, said before it is removed. */
export function removing(r: { address: string; active: boolean; state?: { kind: string } | null; jobs: Pick<Job, 'purpose' | 'till'>[] }) {
  const names = [...new Set(r.jobs.map(jobName))], who = names.length > 1 ? names.slice(0, -1).join(', ') + ' and ' + names.at(-1) : names[0]
  return `${r.active && r.state?.kind === 'on' ? 'This reader is connected and working now. ' : ''}${who} will not read tags with it any more.${r.address ? '' : ' Its key stops working.'}`
}

/** Socket by socket, what is used and what is free, and the button for one more device. */
function Sockets({ readers, here, onOpen, onAdd, onRemove }: { readers: Reader[]; here?: string; onOpen?: (r: Reader) => void; onAdd?: () => void; onRemove?: (r: Reader) => void }) {
  const { devices, all, used, free } = socketsOf(readers)
  return (
    <section className="card pad stack">
      <div className="row between wrap"><div className="grow" style={{ flexBasis: 300 }}><h2>Used and free antennas</h2>
        <p className="muted">{!all ? `No reader is connected${here ? ` at ${here}` : ' yet'}.` : <><b className="num">{used}</b> of <b className="num">{all}</b> in use on {plural(devices.length, 'reader')}. {free ? `${free} free.` : 'All are in use.'}</>} Need more? Each D2184B adds 4 antennas, a U300 adds 4 or 8.</p></div>
        {onAdd && <div className="row wrap"><HandheldButton /><Btn look="primary" icon={<Plus size={18} />} onClick={onAdd}>{all ? 'Connect another device' : 'Connect a device'}</Btn></div>}</div>
      {devices.map(({ r: device, sockets }) => { const r = device as Reader, life = lifeOf(r), never = life?.text === 'Not connected yet'; return <div key={r.id} className="sockets"><div><span className="strong">{r.name}</span><div className="sub">{deviceOf(r)[0]}</div>{life && <Tag kind={life.kind}>{life.text}</Tag>}</div>
        <div className="ports">{sockets.map(({ number, job }) => { const there = pluggedIn(r, number)
          return <button key={number} type="button" className={!job ? '' : there === false || never ? 'used off' : 'used'} disabled={!onOpen} onClick={() => onOpen?.(r)}><b className="num">{number}</b> {job ? jobName(job) : 'Free'}{there === false ? (job ? ', not plugged in' : ', no antenna') : there && !job ? ', antenna plugged in' : ''}</button> })}</div>
        {onRemove && <Btn size="small" icon={<Trash2 size={15} />} title={`Take ${r.name} out of the list`} onClick={() => onRemove(r)}>Remove</Btn>}</div> })}
    </section>
  )
}

/** The devices that can be connected, in words. */
const kinds: [Way, string, string][] = [
  ['net', 'D2184B', '4 antennas more. Plug it into the shop network and type its address.'],
  ['u300', 'Chainway U300', '4 or 8 antennas more. A program on it must send what it reads.'],
  ['self', 'Another reader', 'Any reader that can send what it reads to this system.']]

/** For Admin: all readers and antennas of the shop on one page. */
export function AntennaAdmin() {
  return <><div className="page-head"><div><h1>RFID readers</h1><p>Every counter, the stock desk and the gate need an antenna. When all are in use, connect another reader.</p></div></div><div className="stack wide"><Readers /></div></>
}

/** The readers a page for one store leaves out, by store. Nobody should think that a reader is gone. */
export const readersElsewhere = (readers: { name: string; storeId: string }[], stores: { id: string; name: string }[], here: string) =>
  !here ? [] : stores.filter((s) => s.id !== here).map((s) => { const names = readers.filter((r) => r.storeId === s.id).map((r) => `"${r.name}"`); return { store: s.name, names: names.join(' and '), many: names.length > 1 } }).filter((s) => s.names)

function Readers() {
  const { stores, store, setStore, can, zone } = useSession()
  const { data, loading, error, reload } = useApi<Reader[]>('/rfid/readers')
  // A reader that is switched on or unplugged shows here by itself.
  const watch = data?.some((r) => r.active && r.address)
  useEffect(() => { if (!watch) return; const t = setInterval(() => { if (!document.hidden) reload() }, 3000); return () => clearInterval(t) }, [watch, reload])
  const { data: tills, reload: again } = useApi<TillName[]>('/admin/tills')
  useEffect(() => { const t = setInterval(() => { if (!document.hidden) again() }, 15000); return () => clearInterval(t) }, [again])
  const run = useTry()
  const say = useToast()
  const [edit, setEdit] = useState<Partial<Reader & { way: Way }> | null>(null)
  const way = edit?.way ?? wayOf(edit ?? {})
  const jobs = edit?.jobs ?? []
  const [key, setKey] = useState<{ name: string; key: string; gate?: boolean; u300?: boolean } | null>(null)
  const [renew, setRenew] = useState<Reader | null>(null)
  const [gone, setGone] = useState<Reader | null>(null)
  const [choosing, setChoosing] = useState(false)
  const [found, setFound] = useState<number[] | null>(null)
  const taken = (data ?? []).filter((r) => r.id !== edit?.id && r.address).map((r) => r.address)
  const add = (w: Way) => { setChoosing(false); setEdit({ way: w, name: '', storeId: store || data?.find((r) => r.active)?.storeId || stores[0].id, active: true, address: w === 'net' ? nextAddress(taken) : '', model: w === 'u300' ? 'U300' : '', siren: 34, beep: 0, jobs: [{ number: 1, purpose: 'till', tillId: null, power: cabled(w) ? startPower('till') : 0 }] }); setFound(null) }
  const list = data?.filter((r) => !store || r.storeId === store)
  // Without a name of its own, a reader is called after its place. Whatever else is missing is said next to Save, because the form is long.
  const places = new Set(jobs.map((j) => j.purpose + j.tillId))
  const ownName = freeName(places.size > 1 ? sharedName : jobs[0]?.purpose === 'till' ? `${tills?.find((t) => t.id === jobs[0].tillId)?.name ?? 'Till'} reader` : placeName[jobs[0]?.purpose ?? ''] ?? 'Reader', (data ?? []).filter((r) => r.id !== edit?.id && r.storeId === edit?.storeId).map((r) => r.name))
  const open = (r: Reader) => { setFound(null); const plain = r.name.replace(/ reader \d+$/, ' reader'); setEdit({ ...r, name: [...Object.values(placeName), 'Door reader', sharedName].includes(plain) || tills?.some((t) => plain === `${t.name} reader`) ? '' : r.name }) }
  const missing = !edit ? '' : !jobs.length ? 'Choose a place for at least one antenna.' : jobs.some((j) => j.purpose === 'till' && !j.tillId) ? 'Choose the till of each antenna.' : cabled(way) && !edit.address ? 'Type the address of the reader.' : ''
  const gate = jobs.some((j) => j.purpose === 'door')
  const elsewhere = readersElsewhere(data ?? [], stores, store)
  const antennas = (list ?? []).filter((r) => r.active).flatMap((r) => r.jobs.map((j) => ({ ...j, r })))
  return (
    <>
      {elsewhere.length > 0 && <Notice kind="info"><div className="row between wrap"><span>You see only {stores.find((s) => s.id === store)?.name}. {elsewhere.map((e) => `${e.names} ${e.many ? 'are' : 'is'} at ${e.store}.`).join(' ')}</span><Btn size="small" onClick={() => setStore('')}>Show all stores</Btn></div></Notice>}
      {list && <Sockets here={store ? stores.find((s) => s.id === store)?.name : undefined} readers={list} onOpen={can('settings') ? open : undefined} onAdd={can('settings') ? () => setChoosing(true) : undefined} onRemove={can('settings') ? setGone : undefined} />}
      {choosing && <Modal title="Connect another device" width={520} onClose={() => setChoosing(false)}><div className="pick">{kinds.map(([w, name, text]) => <button key={w} type="button" onClick={() => add(w)}><i><Nfc size={24} /></i><span><b>{name}</b><small>{text}</small></span><ArrowRight size={18} /></button>)}</div></Modal>}
      <section className="card"><Table what={['reader', 'readers']} rows={list} loading={loading && !data} error={error} rowKey={(r) => r.id} onRow={can('settings') ? open : undefined} off={(r) => !r.active} empty={<Empty icon={<Nfc size={34} strokeWidth={1.5} />}>{elsewhere.length ? 'No readers at this store.' : 'No readers yet.'}{HANDHELD && ' A Chainway C72 is not added here. Press Connect a C72 instead.'}</Empty>} cols={[
        { head: 'Reader', cell: (r) => <><span className="strong">{r.name}</span><div className="sub">{stores.find((s) => s.id === r.storeId)?.name}</div></> },
        { head: 'Device', cell: (r) => { const [device, how] = deviceOf(r); return <><span className="strong">{device}</span><div className="sub">{how}</div></> } }, { head: 'Antennas for', cell: (r) => { const names = [...new Set(r.jobs.map(jobName))]; return <span className="wrap-text">{names.join(', ')}</span> } },
        { head: 'Connection', cell: (r) => { const life = lifeOf(r); return <><div className="row tight">{life && <Tag kind={life.kind}>{life.text}</Tag>}<span className={r.address ? 'mono small' : 'muted'}>{r.address || 'Sends by itself'}</span></div>{life?.note && <div className="sub wrap-text">{life.note}</div>}</> } },
        { head: 'Last read', cell: (r) => (r.lastSeenAt ? <span title={dateTime(r.lastSeenAt, zone)}>{ago(r.lastSeenAt)}</span> : 'Never') }, { head: '', cell: (r) => !r.active && <Tag>Off</Tag> }, ...(can('settings') ? [{ head: '', n: true, cell: (r: Reader) => (!r.address ? <Btn size="small" onClick={() => setRenew(r)}>New key</Btn> : r.siren > 0 && r.active && <Btn size="small" icon={<Siren size={15} />} onClick={() => run(async () => { say((await api<{ text: string }>(`/rfid/readers/${r.id}/siren`, { method: 'POST' })).text) })}>Test the alarm</Btn>) }] : [])]} /></section>
      {antennas.length > 0 && <section className="card"><header><h2>Who has which antenna</h2><span className="muted">{plural(antennas.length, 'antenna')} on {plural(new Set(antennas.map((a) => a.r.id)).size, 'reader')}</span></header>
        <Table rows={antennas} loading={false} error="" empty="" rowKey={(a) => a.r.id + a.number} onRow={can('settings') ? (a) => open(a.r) : undefined} cols={[
          { head: 'Antenna', cell: (a) => <b className="num">{a.number}</b> }, { head: 'Reader', cell: (a) => <>{a.r.name}<div className="sub">{deviceOf(a.r)[0]}</div></> },
          { head: 'Counter', cell: (a) => <span className="strong">{jobName(a)}</span> },
          { head: 'Used now by', cell: (a) => (a.purpose === 'till' ? tills?.find((t) => t.id === a.tillId)?.openShift ?? <span className="muted">Nobody, the till is closed</span> : a.purpose === 'stock' ? 'Admin and stock keeper' : a.purpose === 'door' ? sirenText(a.r.siren) : '') },
          { head: 'Range', cell: (a) => (a.r.address ? (a.power ? rangeName(a.power) : 'As the reader is set') : '') },
          { head: '', cell: (a) => { const life = lifeOf(a.r); return life?.kind === 'bad' ? <Tag kind="bad">{life.text}</Tag> : pluggedIn(a.r, a.number) === false && <Tag kind="bad">Not plugged in</Tag> } }]} /></section>}
      {edit && <FormModal title={edit.id ? 'Reader' : 'Connect a device'} width={520} onClose={() => setEdit(null)} missing={missing} save={async () => {
        const name = edit.name?.trim() || ownName
        const body = { name, storeId: edit.storeId, purpose: jobs[0].purpose, tillId: jobs[0].tillId, active: edit.active, address: edit.address, model: edit.model, siren: gate ? edit.siren ?? 0 : 0, beep: cabled(way) ? edit.beep ?? null : null, jobs: jobs.map(({ number, purpose, tillId, power }) => ({ number, purpose, tillId, power })) }
        if (edit.id) await api('/rfid/readers/' + edit.id, { method: 'PUT', body }); else { const r = await api<{ key: string }>('/rfid/readers', { body }); if (!edit.address) setKey({ name, key: r.key, gate, u300: way === 'u300' }) } reload() }}>
        <Field label="Name" help="Leave it empty to use the name shown in grey."><input autoFocus data-first placeholder={ownName} value={edit.name} onChange={(e) => setEdit({ ...edit, name: e.target.value })} /></Field>
        <StoreField value={edit.storeId ?? ''} onChange={(storeId) => setEdit({ ...edit, storeId, jobs: jobs.map((j) => ({ ...j, tillId: null })) })} />
        <Connection r={edit} way={way} taken={taken} onFound={setFound} put={(p) => setEdit((x) => ({ ...x, ...p }))} />
        <Antennas jobs={jobs} count={sockets(way, edit.model)} cable={cabled(way)} tills={(tills ?? []).filter((t) => t.storeId === edit.storeId)} others={tillsElsewhere(tills ?? [], stores, edit.storeId)} off={[1, 2, 3, 4].filter((n) => cabled(way) && (found ? !found.includes(n) : pluggedIn(data?.find((r) => r.id === edit.id), n) === false))} onChange={(jobs) => setEdit({ ...edit, jobs, siren: jobs.some((j) => j.purpose === 'door') && !gate ? 34 : edit.siren })} />
        {gate && cabled(way) && <Field label="Alarm ports of the D2184B" help="A light and a siren are wired to these ports, for example the light to port 3 and the siren to port 4. They go on for 10 seconds. Save, then press Test the alarm in the list and listen for the click."><select value={edit.siren ?? 0} onChange={(e) => setEdit({ ...edit, siren: Number(e.target.value) })}>{sirens.map(([n, t]) => <option key={n} value={n}>{t}</option>)}</select></Field>}
        {cabled(way) && <Field label="Beep of the reader itself" help={edit.beep ? 'It goes on beeping as long as a tag lies in front of it. Choose Off when that is too much.' : 'The computer beeps once for each bulk read.'}><select value={edit.beep ?? ''} onChange={(e) => setEdit({ ...edit, beep: e.target.value === '' ? null : Number(e.target.value) })}>{beeps.map(([n, t]) => <option key={String(n)} value={n ?? ''}>{t}</option>)}</select></Field>}
        {edit.id && <div className="row between wrap"><Check checked={!!edit.active} onChange={(active) => setEdit({ ...edit, active })}>Reader is on</Check><Btn size="small" icon={<Trash2 size={15} />} onClick={() => { setGone(data?.find((r) => r.id === edit.id) ?? null); setEdit(null) }}>Remove this reader</Btn></div>}</FormModal>}
      {gone && <Confirm title={`Remove ${gone.name}?`} action="Remove reader" onClose={() => setGone(null)} onYes={async () => { await api('/rfid/readers/' + gone.id, { method: 'DELETE' }); say(`${gone.name} is removed`); reload() }}>
        <p>{removing(gone)}</p><p>Stock, EPCs and old door alarms stay. To use it again later, press <b>Connect another device</b>.</p></Confirm>}
      {renew && <Confirm title={`New key for ${renew.name}?`} action="Make a new key" onClose={() => setRenew(null)} onYes={async () => { const r = await api<{ key: string }>(`/rfid/readers/${renew.id}/key`, { method: 'POST' }); setKey({ name: renew.name, key: r.key, gate: renew.jobs.some((j) => j.purpose === 'door'), u300: renew.model.startsWith('U300') }) }}><p>The old key stops working at once, so the reader stays silent until it has the new one.</p></Confirm>}
      {key && <Modal title={`Key for ${key.name}`} width={580} fixed onClose={() => {}} footer={<Btn look="primary" onClick={() => setKey(null)}>I have saved it</Btn>}>
        <div className="stack"><Notice kind="warn">Copy this now. It is not shown again.</Notice><div className="card pad mono" style={{ userSelect: 'all' }}>{key.key}</div>
          <p>Set the reader, or the small program beside it, to send what it reads to:</p><div className="card pad mono">POST {location.origin}/api/rfid/reads<br />X-Reader-Key: (the key above)<br />Content-Type: application/json<br /><br />{'{"reads":[{"epc":"E28011700000020A1B2C3D4E","antenna":1,"rssi":-52}]}'}</div>
          {key.gate && <p>When the answer has <span className="mono">"alarm":true</span>, something unpaid is at the gate. The app then switches on the siren{key.u300 ? ' at No. 19 (O2) of the U300' : ' on the port of the reader'}.</p>}</div></Modal>}
    </>
  )
}

function Alerts() {
  const { store, zone } = useSession()
  const run = useTry()
  const { data, loading, error, reload } = useLiveApi<{ id: string; epc: string; at: string; clearedAt: string | null; reader: string; product: string | null; flag: number | null }[]>('/rfid/alerts' + query({ storeId: store }))
  return <section className="card"><Table what={['alert', 'alerts']} rows={data} loading={loading} error={error} rowKey={(a) => a.id} off={(a) => !!a.clearedAt} empty="No alarms. Nothing unpaid went past the gate." cols={[
    { head: 'When', cell: (a) => dateTime(a.at, zone) }, { head: 'Item', cell: (a) => <>{a.product ?? 'Unknown'}<div className="sub mono">{a.epc}</div></> }, { head: 'Door', cell: (a) => a.reader }, { head: 'Flag now', cell: (a) => flagTag(a.flag) },
    { head: '', n: true, cell: (a) => (a.clearedAt ? <Tag>Checked</Tag> : <Btn size="small" onClick={async () => { if (await run(() => api(`/rfid/alerts/${a.id}/clear`, { method: 'POST' }))) reload() }}>Mark as checked</Btn>) }]} /></section>
}

type TagAnswer = { epc: string; ok: boolean; reason: string | null; note?: string | null }

/** Puts tags on items. With `add`, each new tag is also one more item in stock. The EPC is the one on the tag, whoever made it. */
function LinkDialog({ add, first, at, onClose }: { add: boolean; first?: Item; at?: string; onClose: () => void }) {
  const { stores } = useSession()
  const [own, setStoreId] = useOneStore()
  const storeId = at ?? own
  const [item, setItem] = useState<Item | null>(first ?? null)
  const [list, setList] = useState<TagAnswer[]>([])
  const [saving, setSaving] = useState(0)
  const [dates, setDates] = useState(noDates)
  const [sent, setSent] = useState<number | null>(null)
  const run = useTry()
  // A handheld types one tag after another, and reads the same tag many times. Each tag is sent once, in small groups.
  const known = useRef(new Set<string>()), waiting = useRef<string[]>([]), busy = useRef(false)
  // The totals are of every tag. The lines are only of the reader that is chosen now.
  const [from, setFrom] = useState(''), came = useRef(new Map<string, string>())
  const send = async (variantId: string) => {
    if (busy.current) return
    busy.current = true
    await new Promise((r) => setTimeout(r, 250))
    while (waiting.current.length) {
      const epcs = waiting.current.splice(0, 200)
      const saved = await run(async () => {
        const r = await api<TagAnswer[]>('/rfid/link', { body: { variantId, storeId, epcs, addStock: add, expires: dates.expires || null, batchNo: dates.batchNo } })
        setList((l) => [...r, ...l.filter((x) => !r.some((y) => y.epc === x.epc))])
      })
      if (!saved) {
        epcs.forEach((e) => known.current.delete(e))
        setList((l) => [...epcs.map((epc) => ({ epc, ok: false, reason: 'Not saved. Read it again.' })), ...l.filter((x) => !epcs.includes(x.epc))])
      }
      setSaving(waiting.current.length)
    }
    busy.current = false
  }
  const read = (epcs: string[]) => {
    const fresh = epcs.filter((e) => !known.current.has(e))
    if (!fresh.length) return
    fresh.forEach((e) => { known.current.add(e); came.current.set(e, from) })
    waiting.current.push(...fresh)
    setSaving(waiting.current.length)
    void send(item!.id)
  }
  const pick = (i: Item | null) => { known.current.clear(); came.current.clear(); setFrom(''); setItem(i); setList([]); setDates(noDates); setSent(null) }
  const shown = list.filter((l) => came.current.get(l.epc) === from)
  const ok = list.filter((l) => l.ok).length, left = sent ? sent / 1000 - ok : 0
  const dateless = add && !!item?.trackExpiry && !dates.expires
  return (
    <Modal title={add ? 'Add stock with tags' : 'Link tags to stock you have'} width={700} onClose={onClose} footer={<><span className="grow muted">{saving ? 'Saving…' : ok > 0 ? 'Saved' : ''}</span><Btn look="primary" disabled={saving > 0} onClick={onClose}>Done</Btn></>}>
      <div className="stack">
        <p className="muted">{add ? 'For new stock that has tags already, also tags from the company. Each piece keeps the EPC that is on it, and every new tag adds one to stock.' : 'For items already in the stock figure. The figure does not change.'}</p>
        {!item ? <><StoreField value={storeId} onChange={setStoreId} /><div className="field"><span>Product</span><ItemPicker rfid={!add} storeId={storeId} autoFocus data-first placeholder={add ? undefined : 'Find a product marked “Has RFID tags”'} onPick={pick} /></div></>
          : <><div className="row between"><div><div className="strong">{itemName(item)}</div><div className="small muted">{item.sku}{stores.length > 1 && `, ${stores.find((s) => s.id === storeId)?.name}`}</div></div>{!first && <Btn size="small" disabled={saving > 0} onClick={() => pick(null)}>Another product</Btn>}</div>
            {add && <Dates need={item.trackExpiry} value={dates} onChange={setDates} />}
            {dateless ? <Notice>Type the expiry date that is printed on them. Then read the tags.</Notice> : <>
              {add && <OlderFirst storeId={storeId} variantId={item.id} expires={dates.expires} />}
              <div className="grid3"><div><div className="label">{add ? 'Added now' : 'Linked now'}</div><div className="num" style={{ fontSize: '1.9rem', fontWeight: 700 }}>{count(ok)}</div></div><div><div className="label">In stock</div><div className="num" style={{ fontSize: '1.9rem', fontWeight: 700 }}>{qty(item.onHand + (add ? ok * 1000 : 0))}</div></div>
                <Field label="How many came?"><QtyBox placeholder="Optional, to check" value={sent} onChange={setSent} /></Field></div>
              {!!sent && (left > 0 ? <Notice>{plural(left, 'piece')} not read yet.</Notice> : left < 0 ? <Notice kind="warn">{plural(-left, 'more piece was', 'more pieces were')} read than came. Check that no other box is in range.</Notice> : <Notice kind="good">{`All ${count(ok)} are read.`}</Notice>)}
              <TagReader storeId={storeId} onTags={read} onFrom={setFrom} /></>}
            {shown.length > 0 && <div className="feed">{shown.slice(0, 200).map((l) => <div key={l.epc}><span className="grow"><span className="mono">{l.epc}</span>{l.ok && l.note && <div className="sub">{l.note}</div>}</span>{l.ok ? <Tag kind="good">{add ? 'Added' : 'Linked'}</Tag> : <span className="small" style={{ color: 'var(--red-ink)' }}>{l.reason}</span>}</div>)}</div>}</>}
      </div>
    </Modal>
  )
}

type Looked = { epc: string; known: boolean; variantId: string | null; sku: string | null; name: string | null; label: string; barcode: string | null; status: string | null; flag: number | null; expires: string | null; receipt: string | null }
/** Reads tags and says what each one is. Nothing is changed. */
function CheckTags({ onClose }: { onClose: () => void }) {
  const [storeId, setStoreId] = useOneStore()
  const [item, setItem] = useState<Item | null>(null)
  const [list, setList] = useState<Looked[]>([])
  const [from, setFrom] = useState('')
  const seen = useRef(new Set<string>()), round = useRef(0)
  const run = useTry()
  // Also when another reader or the handheld is chosen: what the one before it read does not belong there.
  const again = () => { round.current++; seen.current.clear(); setList([]) }
  const read = (epcs: string[]) => {
    const now = round.current
    const fresh = epcs.filter((e) => !seen.current.has(e))
    if (!fresh.length) return
    fresh.forEach((e) => seen.current.add(e))
    void run(async () => { const r = await api<Looked[]>('/rfid/look', { body: { epcs: fresh } }); if (now === round.current) setList((l) => [...r, ...l]) }).then((ok) => { if (!ok && now === round.current) fresh.forEach((e) => seen.current.delete(e)) })
  }
  const wrong = (l: Looked) => !!item && l.variantId !== item.id
  const skus = new Map<string, { id: string; sku: string; name: string; n: number; wrong: boolean }>()
  for (const l of list) {
    const id = l.variantId ?? '', have = skus.get(id)
    if (have) have.n++
    else skus.set(id, { id, sku: l.sku ?? '', name: l.name ? itemName({ name: l.name, label: l.label }) : 'Not known here', n: 1, wrong: wrong(l) })
  }
  const off = list.filter(wrong).length
  return (
    <Modal title="Check tags" width={780} onClose={onClose} footer={<>{!from && list.length > 0 && <Btn onClick={again}>Start again</Btn>}<span className="grow" /><Btn look="primary" onClick={onClose}>Done</Btn></>}>
      <div className="stack">
        <p className="muted">Read the tags and see the SKU, the flag and the expiry date of each. Nothing is changed.</p>
        <StoreField value={storeId} onChange={setStoreId} />
        {item ? <div className="row between"><div><span className="label">They should all be</span><div className="strong">{itemName(item)} <span className="mono muted">{item.sku}</span></div></div><Btn size="small" onClick={() => setItem(null)}>Any item</Btn></div>
          : <div className="field"><span>Which item should they be? (optional)</span><ItemPicker storeId={storeId} onPick={setItem} /></div>}
        <TagReader storeId={storeId} onTags={read} onFrom={(f) => { setFrom(f); again() }} onStart={again} />
        {list.length === 0 && !from && <Empty icon={<Nfc size={34} strokeWidth={1.5} />}>No tags read yet.</Empty>}
        {item && list.length > 0 && (off ? <Notice kind="bad">{`${plural(off, 'tag is', 'tags are')} not ${itemName(item)}.`}</Notice> : <Notice kind="good">{list.length === 1 ? `It is ${itemName(item)}.` : `All ${count(list.length)} are ${itemName(item)}.`}</Notice>)}
        {list.length > 0 && <section className="card"><Table what={['item', 'items']} rows={[...skus.values()].sort((a, b) => b.n - a.n)} rowKey={(r) => r.id} empty="" cols={[{ head: 'SKU', cell: (r) => <span className="mono">{r.sku}</span> }, { head: 'Item', cell: (r) => <>{r.name} {r.wrong && <Tag kind="bad">Wrong item</Tag>}</> }, { head: 'Tags', n: true, cell: (r) => <b>{count(r.n)}</b> }]} /></section>}
        {list.length > 0 && <section className="card"><Table what={['tag', 'tags']} rows={list} rowKey={(l) => l.epc} empty="" cols={[{ head: 'EPC', cell: (l) => <><span className="mono">{l.epc}</span>{l.barcode && <div className="sub">Barcode in the tag: {l.barcode}</div>}</> }, { head: 'SKU', cell: (l) => <span className="mono">{l.sku}</span> }, { head: 'Expires', cell: (l) => l.expires && day(l.expires) },
          { head: 'Flag', cell: (l) => <>{!l.known ? <Tag kind="warn">{l.sku ? 'Not added yet' : 'Unknown'}</Tag> : flagTag(l.flag) || (l.status ? statusTag(l.status) : <Tag>In another store</Tag>)}{wrong(l) && <> <Tag kind="bad">Wrong item</Tag></>}{l.receipt && <div className="sub">{l.receipt}</div>}</> }]} /></section>}
      </div>
    </Modal>
  )
}
