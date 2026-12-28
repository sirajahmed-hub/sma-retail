import { useState, type ReactNode } from 'react'
import { Link } from '../lib/nav'
import { ArrowLeftRight, Boxes, CalendarClock, ChevronRight, Circle, CircleCheck, ClipboardList, DoorOpen, Nfc, Package, PackageCheck, PackagePlus, Receipt, HandCoins, PackageX, ShoppingBasket, ShoppingCart, Tags, TrendingUp, Users, Wallet, Flag, PackageMinus, RefreshCwOff, ServerCrash } from 'lucide-react'
import { query } from '../lib/api'
import { useLiveApi } from '../lib/live'
import { Bars, DailySales, type Day } from '../lib/charts'
import { ago, count, dateTime, day, methodName, plural, qty, rs, rsShort } from '../lib/format'
import { Empty, itemName, Notice, Seg, Table, Tag } from '../lib/ui'
import { useSession } from './session'
import { Tile } from './tile'
import { moveName } from './Stock'

type Work = {
  inStock: number; out: number; tags: number | null
  low: { id: string; storeId: string; store: string; name: string; label: string; sku: string; unit: string; onHand: number; reorderPoint: number }[]
  orders: { id: string; number: number; status: string; expected: string | null; supplier: string; items: number }[] | null
  transfers: { id: string; number: number; sentAt: string; from: string; items: number }[] | null
  counts: { id: string; name: string; startedAt: string }[] | null
  moves: { id: string; at: string; kind: string; qty: number; note: string; name: string; label: string; by: string | null }[] | null
}

type Dash = {
  start: { products: boolean; stock: boolean; staff: boolean; till: boolean } | null
  work: Work | null
  today: string; days: Day[] | null; top: { name: string; qty: number; total: number }[] | null; payments: { method: string; amount: number }[] | null
  flagged: number; refused: number; lowStock: number; expiring: number; doorAlerts: number; owedToUs: number | null; weOwe: number | null
  tills: { id: string; name: string; store: string; lastSeenAt: string | null; enrolled: boolean; silent: boolean; open: boolean }[]
}

/** Shown until the first sale. Each step ticks itself off. */
function Start({ done }: { done: NonNullable<Dash['start']> }) {
  const steps: [boolean, string, string, string][] = [
    [done.products, 'Add your items', 'Names, prices, barcodes, sizes and colours.', '/products'],
    [done.stock, 'Enter the stock you have', 'Do a stock count, or receive an order from a supplier.', '/stock/counts'],
    [done.staff, 'Add your staff', 'Each person gets their own staff number and PIN.', '/admin/staff'],
    [done.till, 'Set up a till', 'Get its address and code here, and type them on the selling computer.', '/admin/tills'],
  ]
  return (
    <section className="card"><header><h2>Getting started</h2><span className="muted small">{steps.filter((s) => s[0]).length} of {steps.length} done</span></header>
      <div className="body steps">{steps.map(([ok, title, text, to]) => (
        <Link key={to} to={to} className="btn quiet" style={{ justifyContent: 'flex-start', whiteSpace: 'normal', textAlign: 'left', padding: '9px 10px', minHeight: 56, color: 'var(--ink)' }}>
          <span style={{ color: ok ? 'var(--green-ink)' : 'var(--ink-2)' }}>{ok ? <CircleCheck size={20} aria-label="Done" /> : <Circle size={20} aria-label="To do" />}</span>
          <span className="grow">{title}<br /><span className="small muted" style={{ fontWeight: 400 }}>{text}</span></span><ChevronRight size={17} /></Link>))}</div></section>
  )
}

/** The jobs this person may do, one press away. For people who do not see sales figures. */
function Quick() {
  const { can } = useSession()
  const jobs: [boolean, ReactNode, string, string, string][] = [
    [can('stock') && can('products'), <Package size={21} />, 'New item', 'Something you have not sold before', '/stock?add=item'],
    [can('stock'), <PackagePlus size={21} />, 'Add stock', 'Type how many came in', '/stock?add=stock'],
    [can('stock') && can('rfid'), <Nfc size={21} />, 'Add stock with tags', 'Read RFID tags into stock', '/stock?add=tags'],
    [can('purchasing'), <PackageCheck size={21} />, 'Receive goods', 'From a supplier order', '/buying'],
    [can('stock'), <ClipboardList size={21} />, 'Count stock', 'By barcode, tag or hand', '/stock/counts'],
    [can('stock'), <ArrowLeftRight size={21} />, 'Transfers', 'Send to or receive from a store', '/stock/transfers'],
    [can('purchasing'), <ShoppingCart size={21} />, 'What to reorder', 'Items running low', '/buying?suggest=1'],
    [can('products'), <Tags size={21} />, 'Inventory', 'Items, prices and labels', '/products'],
    [can('customers'), <Users size={21} />, 'Clients', 'Details, credit and points', '/customers'],
    [can('money'), <Wallet size={21} />, 'Money', 'Expenses and payments', '/money'],
    [can('review'), <Receipt size={21} />, 'Sales', 'Receipts and reviews', '/sales'],
  ]
  return <nav className="quick" aria-label="Quick actions">{jobs.filter((j) => j[0]).map(([, icon, title, text, to]) => <Link key={title} to={to} className="card"><i>{icon}</i><span>{title}<small>{text}</small></span></Link>)}</nav>
}

/** The figures and lists for someone who looks after the stock. */
function WorkTiles({ w, low }: { w: Work; low: number }) {
  return (
    <div className="tiles">
      <Tile icon={<Boxes size={20} />} tone="green" to="/stock?show=in" label="Items in stock" value={count(w.inStock)} note="Sizes and colours counted separately" />
      <Tile icon={<PackageMinus size={20} />} tone="amber" to="/stock?show=low" label="Running low" value={count(low)} note="Order more of these" />
      <Tile icon={<PackageX size={20} />} tone="red" to="/stock?show=out" label="Out of stock" value={count(w.out)} note="Nothing left to sell" />
      {w.tags !== null && <Tile icon={<Nfc size={20} />} tone="plain" to="/stock/rfid?view=tags" label="RFID tags in stock" value={count(w.tags)} note="One for each tagged item" />}
    </div>
  )
}
function WorkLists({ w }: { w: Work }) {
  const { stores, store, zone, can } = useSession()
  return (
    <>
      <section className="card"><header><h2>Running low</h2>{w.low.length > 0 && can('purchasing') && <Link to="/buying?suggest=1" className="small">Order more</Link>}</header><div style={{ marginTop: 8 }}><Table rows={w.low} rowKey={(r) => r.id + r.storeId} empty="Nothing is running low." cols={[
        { head: 'Item', cell: (r) => <><span className="strong">{itemName(r)}</span><div className="sub">{r.sku}{stores.length > 1 && !store && `, ${r.store}`}</div></> },
        { head: 'Reorder at', n: true, cell: (r) => (r.reorderPoint ? qty(r.reorderPoint) : '') }, { head: 'In stock', n: true, cell: (r) => <b style={{ color: r.onHand <= 0 ? 'var(--red-ink)' : 'var(--amber-ink)' }}>{qty(r.onHand)}{r.unit !== 'pc' && ` ${r.unit}`}</b> }]} /></div></section>
      {w.moves && <section className="card"><header><h2>Latest stock changes</h2><span className="small muted">Sales not shown</span></header><div style={{ marginTop: 8 }}><Table rows={w.moves} rowKey={(m) => m.id} empty="No stock changes yet." cols={[
        { head: 'When', cell: (m) => dateTime(m.at, zone) }, { head: 'Item', cell: (m) => <span className="strong">{itemName(m)}</span> }, { head: 'What', cell: (m) => <>{moveName[m.kind] ?? m.kind}<div className="sub">{[m.note !== moveName[m.kind] && m.note, m.by].filter(Boolean).join(', ')}</div></> },
        { head: 'Quantity', n: true, cell: (m) => (m.qty > 0 ? '+' : '') + qty(m.qty) }]} /></div></section>}
    </>
  )
}
function Arriving({ w, today }: { w: Work; today: string }) {
  const { zone, can } = useSession()
  const rows: [string, string, string, string, boolean][] = [
    ...(w.counts ?? []).map((c): [string, string, string, string, boolean] => [c.id, c.name, `Count started ${dateTime(c.startedAt, zone)}, not finished`, '/stock/counts/' + c.id, false]),
    ...(w.transfers ?? []).map((t): [string, string, string, string, boolean] => [t.id, `Transfer ${t.number} from ${t.from}`, `${plural(t.items, 'item')}, sent ${dateTime(t.sentAt, zone)}`, '/stock/transfers', false]),
    ...(w.orders ?? []).map((o): [string, string, string, string, boolean] => [o.id, `Order ${o.number} from ${o.supplier}`, `${plural(o.items, 'item')} to come${o.expected ? `, expected ${day(o.expected)}` : ''}`, '/buying', !!o.expected && o.expected < today]),
  ]
  if (!can('stock', 'purchasing')) return null
  return <section className="card"><header><h2>Arriving and unfinished</h2></header>{rows.length === 0 ? <Empty icon={<CircleCheck size={34} strokeWidth={1.5} />}>Nothing on the way.</Empty>
    : <div className="body stack tight">{rows.map(([id, title, text, to, late]) => <Link key={id} to={to} className="btn quiet block" style={{ justifyContent: 'flex-start', whiteSpace: 'normal', textAlign: 'left', padding: '9px 10px', minHeight: 56, color: 'var(--ink)' }}><span className="grow">{title}<br /><span className="small muted" style={{ fontWeight: 400 }}>{text}</span></span>{late && <Tag kind="warn">Late</Tag>}<ChevronRight size={17} /></Link>)}</div>}</section>
}

export default function Home() {
  const { store, stores, can } = useSession()
  const { data: d, error, loading } = useLiveApi<Dash>('/dashboard' + query({ storeId: store }))
  const [view, setView] = useState<'chart' | 'table'>('chart')
  if (error) return <div className="page"><Notice kind="bad">{error}</Notice></div>
  if (!d) return <div className="loading" />
  const today = d.days?.[d.days.length - 1]
  const silent = d.tills.filter((t) => t.silent)
  const todo: [boolean, ReactNode, string, string, string][] = [
    [can('reports', 'review') && d.flagged > 0, <Flag size={18} />, plural(d.flagged, 'sale') + ' to review', 'The till or the server noticed something unusual.', '/sales?show=flagged'],
    [can('audit') && d.refused > 0, <ServerCrash size={18} />, plural(d.refused, 'till record') + ' refused', 'In the last 7 days. The full record is in the audit log.', '/admin/audit?q=till.refused'],
    [can('rfid', 'stock') && d.doorAlerts > 0, <DoorOpen size={18} />, plural(d.doorAlerts, 'door alert'), 'An unsold tagged item passed a door reader.', '/stock/rfid?view=alerts'],
    [can('stock', 'purchasing') && d.lowStock > 0, <PackageMinus size={18} />, plural(d.lowStock, 'item') + ' running low', 'Few are left, or at the reorder level.', can('purchasing') ? '/buying?suggest=1' : '/stock?show=low'],
    [can('stock', 'purchasing', 'reports') && d.expiring > 0, <CalendarClock size={18} />, plural(d.expiring, 'batch', 'batches') + ' expiring', 'Within 30 days, or already past the date.', '/stock?show=expiring'],
    [silent.length > 0, <RefreshCwOff size={18} />, plural(silent.length, 'till') + ' not in touch', `${silent.map((t) => t.name).join(', ')}. Sales there may not have been sent.`, can('settings') ? '/admin/tills' : '/'],
  ]
  const shown = todo.filter((t) => t[0])
  return (
    <div className="page" aria-busy={loading}>
      <div className="page-head"><div><h1>{day(d.today, true)}</h1><p>{store || stores.length === 1 ? stores.find((s) => s.id === store)?.name : 'All stores'}</p></div></div>
      {d.start && <Start done={d.start} />}
      {today && (
        <div className="tiles">
          <Tile icon={<Receipt size={20} />} tone="plain" label="Sales today" value={rs(today.total)} note={plural(today.count, 'sale')} />
          <Tile icon={<ShoppingBasket size={20} />} tone="plain" label="Average sale" value={rs(today.count ? Math.round(today.total / today.count / 100) * 100 : 0)} note="Today" />
          {today.profit !== null && <Tile icon={<TrendingUp size={20} />} tone="plain" label="Gross profit today" value={rs(today.profit)} note="After tax and cost of goods" />}
          {d.owedToUs !== null && <Tile icon={<HandCoins size={20} />} tone="plain" to="/money/owed" label="Customers owe you" value={rsShort(d.owedToUs)} note={`You owe suppliers ${rsShort(d.weOwe ?? 0)}`} />}
        </div>
      )}
      {!d.days && <Quick />}
      {d.work && <WorkTiles w={d.work} low={d.lowStock} />}
      <div className={d.days || d.work ? 'split' : 'stack wide'}>
        {(d.days || d.work) && <div className="stack wide">
          {d.work && <WorkLists w={d.work} />}
          {d.days && (
            <section className="card"><header><h2>Sales, last 28 days</h2><Seg label="Show as" value={view} onChange={setView} options={[['chart', 'Chart'], ['table', 'Table']]} /></header>
              <div className="body">{d.days.every((x) => x.total === 0) ? <Empty>No sales in the last 28 days.</Empty> : view === 'chart' ? <DailySales days={d.days} /> : <div style={{ maxHeight: 300, overflow: 'auto', margin: '0 -20px' }}><Table all rows={[...d.days].reverse()} rowKey={(r) => r.date} empty="No sales." cols={[
                { head: 'Day', cell: (r) => day(r.date) }, { head: 'Sales', n: true, cell: (r) => count(r.count) }, { head: 'Total', n: true, cell: (r) => rs(r.total) }, ...(d.days![0].profit !== null ? [{ head: 'Gross profit', n: true, cell: (r: Day) => rs(r.profit ?? 0) }] : [])]} /></div>}</div></section>
          )}
          {d.top && <section className="card"><header><h2>Best sellers, last 7 days</h2></header><div className="body">{d.top.length ? <Bars rows={d.top.map((t) => ({ name: t.name, amount: t.total, note: qty(t.qty) + ' sold' }))} value={rs} /> : <Empty>No sales in the last 7 days.</Empty>}</div></section>}
        </div>}
        <div className="stack wide">
          <section className="card"><header><h2>Needs attention</h2></header>
            {shown.length === 0 ? <Empty icon={<CircleCheck size={34} strokeWidth={1.5} />}>Nothing needs attention.</Empty>
              : <div className="body stack tight">{shown.map(([, icon, title, text, to]) => <Link key={title} to={to} className="btn quiet block" style={{ justifyContent: 'flex-start', whiteSpace: 'normal', textAlign: 'left', padding: '9px 10px', minHeight: 56, color: 'var(--ink)' }}>
                <span style={{ color: 'var(--amber-ink)' }}>{icon}</span><span className="grow">{title}<br /><span className="small muted" style={{ fontWeight: 400 }}>{text}</span></span><ChevronRight size={17} /></Link>)}</div>}
          </section>
          {d.work && <Arriving w={d.work} today={d.today} />}
          <section className="card"><header><h2>Tills</h2></header><div className="body stack">{d.tills.map((t) => (
            <div key={t.id} className="row between"><div><div className="strong">{t.name}</div><div className="small muted">{stores.length > 1 && `${t.store}. `}{t.enrolled ? `In touch ${ago(t.lastSeenAt)}` : 'Not set up yet'}</div></div>{t.silent ? <Tag kind="warn">No contact</Tag> : t.open ? <Tag kind="good">Open</Tag> : <Tag>Closed</Tag>}</div>))}{d.tills.length === 0 && <p className="muted">No tills yet. Add one in Admin.</p>}</div></section>
          {d.payments && d.payments.length > 0 && <section className="card"><header><h2>How people paid, last 7 days</h2></header><div className="body"><Bars rows={[...d.payments].sort((a, b) => b.amount - a.amount).map((p) => ({ name: methodName[p.method], amount: p.amount }))} value={rs} /></div></section>}
        </div>
      </div>
    </div>
  )
}
