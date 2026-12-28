import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Trash2, UserRoundPlus } from 'lucide-react'
import { api, messageOf, query } from '../lib/api'
import { ClientEntry, LEVELS, type Client } from '../lib/client'
import { best } from '../lib/look'
import { count, dateTime, day, matches, money, percent, qty as showQty, rs } from '../lib/format'
import { Grid, gridKey, unmarked, type GridCol } from '../lib/grid'
import { Btn, Check, Empty, Field, FormModal, Modal, Notice, QtyBox, Table, Tag, useToast, useTry } from '../lib/ui'
import { Say } from './FindItem'
import { addressOf, till, useTill, type ClientDetails, type Good, type Person, type Sold } from './engine'

// The Clients key of the till: find, new, edit, ship to and history, and the log of goods customers asked for.

export type ClientWay = 'name' | 'company' | 'number' | 'phone' | 'email'
const ways: [ClientWay, string, string, string][] = [['name', 'F5', 'Name', 'a name'], ['company', 'F6', 'Company', 'a company'], ['number', 'F7', 'Cust No.', 'a customer number'], ['phone', 'F8', 'Phone', 'a phone number'], ['email', 'F9', 'Email', 'an email address']]
const up = new Intl.Collator('en', { numeric: true, sensitivity: 'base' }).compare
const bare = (phone = '') => phone.replace(/[\s()+-]/g, '')
const custNo = (c: Person) => c.accountNo || String(c.number)
const sortBy: Record<ClientWay, (c: Person) => string> = { name: (c) => c.name, company: (c) => c.company ?? '', number: custNo, phone: (c) => c.phone || c.mobile || '', email: (c) => c.email ?? '' }

/** The clients that fit, in the order of what is searched in. Who has nothing there comes last. */
export function findClients(all: Person[], way: ClientWay, text: string): Person[] {
  const t = text.trim(), digits = /^\+?[\d\s()-]{4,}$/.test(t) ? bare(t) : '', by = sortBy[way]
  const phone = (c: Person) => matches(t, c.phone, c.mobile) || (digits !== '' && (bare(c.phone).includes(digits) || bare(c.mobile).includes(digits)))
  const fits: Record<ClientWay, (c: Person) => boolean> = {
    // Name is where the window starts, so it also takes a company, a phone number or a customer number.
    name: (c) => matches(t, c.name, c.company, custNo(c)) || phone(c), company: (c) => matches(t, c.company), number: (c) => matches(t, custNo(c), String(c.number)), phone, email: (c) => matches(t, c.email),
  }
  const found = all.filter((c) => !t || fits[way](c))
  // What begins with the typed letters comes alone: a first name, a last name, a company or a number. When nothing does, everything that fits is shown.
  const starts: Record<ClientWay, (c: Person) => (string | undefined)[]> = { name: (c) => [c.name, ...c.name.split(/\s+/), c.company, custNo(c), c.phone, c.mobile], company: (c) => [c.company], number: (c) => [custNo(c), String(c.number)], phone: (c) => [c.phone, c.mobile], email: (c) => [c.email] }
  const first = t ? found.filter((c) => starts[way](c).some((x) => x?.toLowerCase().startsWith(t.toLowerCase()))) : []
  return (first.length ? first : found).sort((a, b) => Number(!by(a)) - Number(!by(b)) || up(by(a), by(b)) || up(a.name, b.name))
}

type Full = ClientDetails & { creditLeft: number }
const exempt = (d: Partial<Person>) => [d.exemptTax1, d.exemptTax2].map((on, i) => on && taxNames()[i]).filter(Boolean).join(', ')
const level = (d: Partial<Person>) => LEVELS.find(([n]) => n === (d.priceLevel ?? 1))?.[1]

/** Every column of the client list. This till has the first ones saved; the others are asked for when they are in sight. */
const columns = (of: (c: Person) => Partial<Full>, all: boolean): GridCol<Person>[] => [
  { key: 'name', head: 'First Name', w: 130, cell: (c) => c.firstName ?? c.name }, { key: 'last', head: 'Last Name', w: 130, sort: false, cell: (c) => c.lastName }, { key: 'company', head: 'Company', w: 160, cell: (c) => c.company },
  { key: 'number', head: 'Cust No.', w: 88, cell: custNo }, { key: 'phone', head: 'Phone', w: 130, cell: (c) => c.phone }, { key: 'email', head: 'Email Address', w: 190, cell: (c) => c.email }, { key: 'mobile', head: 'Mobile', w: 130, sort: false, cell: (c) => c.mobile },
  ...(all ? ([['address1', 'Address 1', 190], ['address2', 'Address 2', 140], ['city', 'City', 110], ['state', 'State', 100], ['zip', 'Zip', 76], ['country', 'Country', 100], ['ext', 'Ext.', 60], ['fax', 'Fax', 120], ['website', 'Web Site', 160], ['clientType', 'Cust. Type', 104]] as [keyof Full, string, number][]).map(([k, head, w]): GridCol<Person> => ({ key: k, head, w, sort: false, cell: (c) => of(c)[k] as string })) : []),
  ...(all ? [{ key: 'birthday', head: 'Birthday', w: 112, sort: false, cell: (c: Person) => of(c).birthday && day(of(c).birthday!) }] : []),
  { key: 'level', head: 'Price Level', w: 100, sort: false, cell: level }, { key: 'discount', head: 'Discount', w: 84, n: true, sort: false, cell: (c) => (c.discountBp ? percent(c.discountBp) : '') }, { key: 'exempt', head: 'Tax Exempt', w: 130, sort: false, cell: exempt },
  ...(all ? [{ key: 'points', head: 'Points', w: 76, n: true, sort: false, cell: (c: Person) => (of(c).points ? count(of(c).points!) : '') }, { key: 'lastPurchase', head: 'Last Purchase', w: 122, sort: false, cell: (c: Person) => of(c).lastPurchase && day(of(c).lastPurchase!) }, { key: 'shipTo', head: 'Ship To', w: 200, sort: false, cell: (c: Person) => of(c).shipTo }] : []),
]

/** Everything Client Entry keeps about the marked client, at a glance. */
function ClientFacts({ c, full, note }: { c: Person; full?: Full; note?: string }) {
  const d: Partial<Full> = full ?? c
  const row = (text: string, value: string | false | null | undefined, wide = false) => <div className={wide ? 'wide' : undefined}><dt>{text}</dt><dd>{value || (full && <span className="muted">–</span>)}</dd></div>
  return (
    <section className="client-facts" aria-label={'Details of ' + c.name}>
      <h3>{[d.title, d.firstName, d.lastName].filter(Boolean).join(' ') || c.name}</h3>
      {note && <p className="muted small">{note}</p>}
      <dl>
        {row('Company', d.company, true)}
        {row('Address 1', d.address1, true)}{row('Address 2', d.address2, true)}
        {row('City', d.city)}{row('Zip', d.zip)}{row('State', d.state)}{row('Country', d.country)}
        {row('Email', d.email, true)}{row('Web site', d.website, true)}
        {row('Phone', d.phone)}{row('Ext.', d.ext)}{row('Mobile', d.mobile)}{row('Fax', d.fax)}
        {row('Cust. type', d.clientType)}{row('Birthday', d.birthday && day(d.birthday))}
        {row('Price level', level(d))}{row('Discount', percent(d.discountBp ?? 0))}
        {row('Points', full && count(full.points))}{row('Credit left', full && rs(full.creditLeft))}
        {row('Cust no.', custNo(c))}{row('Last sale', d.lastPurchase && day(d.lastPurchase))}
        {row('Tax exempt', exempt(d) || 'No', true)}{row('Ship to', d.shipTo, true)}
      </dl>
    </section>
  )
}

/**
 * The FIND CLIENT window of Retail Plus: Search at the top with the keys that choose what to search in, and under it every column of the client list.
 * That column moves to the front, gets the tint and sorts the list. Finding works without a connection, on what this till has saved.
 */
export function FindCustomer({ onClose, onNew }: { onClose: () => void; onNew: () => void }) {
  const { catalog, online, user } = useTill()
  const [way, setWay] = useState<ClientWay>('name')
  const [text, setText] = useState('')
  const [at, setAt] = useState(unmarked()) // nobody is chosen until someone chooses
  const [help, setHelp] = useState(false)
  // Edit and History take the place of the list and come back to it. Neither puts the client on the sale.
  const [opened, setOpened] = useState<{ what: 'edit' | 'history'; c: Person } | null>(null)
  const box = useRef<HTMLInputElement>(null)
  const server = online && !user?.offline
  const rows = useMemo(() => findClients(catalog?.customers ?? [], way, text), [catalog, way, text])
  const mark = Math.min(at < 0 && text.trim() && rows.length === 1 ? 0 : at, rows.length - 1), marked = rows[mark] as Person | undefined
  const pick = (c?: Person) => { if (!c) return; till.setCustomer(c); onClose() }

  // Addresses and birthdays are not saved on the till. They are asked for the lines in sight, and forgotten with this window.
  const [full, setFull] = useState<Record<string, Full>>({})
  const [failed, setFailed] = useState('')
  const asked = useRef(new Set<string>())
  const need = useCallback((first: number, last: number) => {
    const ids = server ? rows.slice(first, last + 1).map((c) => c.id).filter((id) => !asked.current.has(id)).slice(0, 100) : []
    if (!ids.length) return
    ids.forEach((id) => asked.current.add(id))
    api<Full[]>('/till/customers/details' + query({ ids: ids.join(',') })).then((got) => { setFailed(''); setFull((x) => ({ ...x, ...Object.fromEntries(got.map((c) => [c.id, c])) })) })
      .catch((e) => { ids.forEach((id) => asked.current.delete(id)); setFailed(messageOf(e)) })
  }, [rows, server])
  // A new name moves the client in the list, and it may no longer fit what was typed.
  const saved = (id: string) => {
    asked.current.delete(id); setFull(({ [id]: _, ...rest }) => rest)
    const all = till.state.catalog?.customers ?? [], place = (t: string) => findClients(all, way, t).findIndex((c) => c.id === id), here = place(text)
    if (here < 0) setText('')
    setAt(Math.max(0, here < 0 ? place('') : here))
  }

  const by = (w: ClientWay) => { setWay(w); setText(''); setAt(unmarked()); box.current?.focus() }
  const show = (what: 'edit' | 'history') => marked && setOpened({ what, c: marked })
  const finds = ways.map(([w, key, name]) => ({ key, text: name, act: () => by(w), on: way === w, off: false }))
  const keys = [{ key: 'F2', text: 'History', act: () => show('history'), off: !server || !marked }, { key: 'F3', text: 'New', act: onNew, off: !server }, { key: 'F10', text: 'Edit', act: () => show('edit'), off: !server || !marked }, { key: 'F12', text: 'Cancel', act: onClose, off: false }]
  const act = useRef<{ key: string; act: () => void; off: boolean }[]>([])
  act.current = [...finds, ...keys, { key: 'F1', act: () => setHelp(true), off: false }]
  useEffect(() => {
    if (opened || help) return
    const press = (e: KeyboardEvent) => {
      const k = act.current.find((k) => k.key === e.key)
      if (!k) return
      e.preventDefault()
      if (!k.off && !e.repeat) k.act()
    }
    window.addEventListener('keydown', press)
    return () => window.removeEventListener('keydown', press)
  }, [opened, help])

  const all = columns((c) => full[c.id] ?? c, server)
  const cols = [...all.filter((c) => c.key === way), ...all.filter((c) => c.key !== way)].map((c) => ({ ...c, tint: c.key === way }))
  if (opened?.what === 'edit') return <EditCustomer id={opened.c.id} onSaved={saved} onClose={() => setOpened(null)} />
  if (opened) return <CustomerHistory customer={opened.c} onClose={() => setOpened(null)} />
  return (
    <Modal title="FIND CLIENT" width={1280} onClose={onClose}>
      <form className="find-item" onSubmit={(e) => { e.preventDefault(); pick(marked) }}>
        <div className="look-for"><label htmlFor="look-client">Search</label><input id="look-client" ref={box} data-first="" className="input" autoComplete="off" spellCheck={false} placeholder={`Type ${ways.find(([w]) => w === way)![3]}`} value={text} onChange={(e) => { setText(e.target.value); setAt(unmarked()) }} onKeyDown={(e) => { const to = e.key === 'Enter' && !marked && text.trim() && rows.length ? 0 : gridKey(e.key, mark, rows.length); if (to !== null) { e.preventDefault(); setAt(to) } }} /><Btn onClick={() => setHelp(true)}>Help</Btn></div>
        <div className="keys-row five" role="group" aria-label="Search by">{finds.map((k) => <button key={k.key} type="button" className="fkey" aria-pressed={k.on} onClick={k.act}><span>{k.text}</span><kbd>{k.key}</kbd></button>)}</div>
        <div className="list-and-facts"><Grid label="Clients" cols={cols} count={rows.length} row={(i) => rows[i]} at={mark} onAt={setAt} onOpen={(c) => pick(c)} sort={way} onSort={(k) => by(k as ClientWay)} need={need} empty={text ? `Nobody matches “${text.trim()}”.` : 'No clients yet.'} />
          {marked ? <ClientFacts c={marked} full={full[marked.id]} note={server ? failed : 'Offline: the rest shows when this till is connected.'} /> : <section className="client-facts none">{rows.length > 0 && 'Choose a client to see everything about them.'}</section>}</div>
        <div className="keys-row five" role="group" aria-label="Keys">{keys.map((k) => <button key={k.key} type="button" className="fkey" disabled={k.off} onClick={k.act}><span>{k.text}</span><kbd>{k.key}</kbd></button>)}<button type="submit" className="fkey ok" disabled={!marked}><span>OK</span><kbd>Enter</kbd></button></div>
      </form>
      {help && <Say title="Help" onClose={() => setHelp(false)}><p>Press <b>Name</b>, <b>Company</b>, <b>Cust No.</b>, <b>Phone</b> or <b>Email</b> to choose what to search in. The list is sorted by it. Then type in <b>Search</b>.</p><p style={{ marginTop: 8 }}>Choose a line with the arrow keys or the mouse and press <b>Enter</b> to put the client on the sale. Scroll the list sideways for more columns. <b>Edit</b> opens everything to change it, and <b>History</b> shows what they bought.</p></Say>}
    </Modal>
  )
}

const taxNames = () => { const rates = till.state.catalog?.taxRates ?? []; return [1, 2].map((n) => { const named = rates.filter((r) => (r.number ?? 1) === n && r.rateBp > 0).map((r) => r.name); return named.length ? `Tax ${n} (${named.join(', ')})` : `Tax ${n}` }) }

/** Client Entry at the till: a new client, or the one on this sale. Either way they go on the sale. Opened from the list (onSaved), only the client on this sale changes it. */
export function EditCustomer({ id, onClose, onSaved }: { id?: string; onClose: () => void; onSaved?: (id: string) => void }) {
  const { catalog } = useTill()
  const [first, setFirst] = useState<ClientDetails | null>(null)
  const [error, setError] = useState('')
  const say = useToast()
  useEffect(() => { if (id) api<{ client: ClientDetails }>('/till/customers/' + id).then((r) => setFirst(r.client)).catch((e) => setError(messageOf(e))) }, [id])
  if (id && !first) return <Modal title="CLIENT ENTRY" width={480} onClose={onClose}>{error ? <Notice kind="bad">{error}</Notice> : <div className="loading" />}</Modal>
  return <ClientEntry first={first ? { ...first, priceLevel: first.priceLevel ?? 1, discountBp: first.discountBp ?? 0, company: first.company ?? '', mobile: first.mobile ?? '', exemptTax1: !!first.exemptTax1, exemptTax2: !!first.exemptTax2 } as Client : undefined} terms={till.can('customers')} types={catalog?.clientTypes} taxNames={taxNames()} onClose={onClose}
    onSave={async (changes, old) => {
      const c = await api<ClientDetails>('/till/customers' + (old ? '/' + old : ''), { method: old ? 'PUT' : 'POST', body: changes })
      if (!onSaved || till.state.cart.customer?.id === c.id) till.setCustomer(c, { billTo: addressOf(c), shipTo: c.shipTo })
      if (onSaved) { await till.refresh(); onSaved(c.id) } else void till.refresh()
      say(old ? 'Client saved' : `${c.name} added. Account number ${c.accountNo}`); onClose()
    }} />
}

export function ShipToDialog({ onClose }: { onClose: () => void }) {
  const { cart } = useTill()
  const [text, setText] = useState(cart.shipTo ?? '')
  const [note, setNote] = useState(cart.saleNote ?? '')
  return (
    <FormModal title="Ship To" width={460} action="OK" onClose={onClose} save={async () => till.edit({ shipTo: text.trim() || undefined, saleNote: note.trim() || undefined })}>
      <Field label="Where the goods go" help="Leave it empty when it is the same as Bill To."><textarea className="input" data-first="" rows={4} maxLength={400} value={text} onChange={(e) => setText(e.target.value)} /></Field>
      <Field label="Message on the receipt (optional)"><input maxLength={300} value={note} onChange={(e) => setNote(e.target.value)} /></Field>
      {cart.shipTo && <div><Btn size="small" onClick={() => setText('')}>Same as Bill To</Btn></div>}
    </FormModal>
  )
}

/** What this client bought, and what they may still spend. */
export function CustomerHistory({ customer, onClose }: { customer: Person; onClose: () => void }) {
  const { catalog } = useTill()
  const [info, setInfo] = useState<{ client: ClientDetails; points: number; pointsValue: number; creditLeft: number } | null>(null)
  const [sales, setSales] = useState<Sold[]>()
  const [error, setError] = useState('')
  useEffect(() => { Promise.all([api<NonNullable<typeof info>>('/till/customers/' + customer.id), api<Sold[]>('/till/sales' + query({ customerId: customer.id }))]).then(([i, x]) => { setInfo(i); setSales(x) }).catch((e) => setError(messageOf(e))) }, [customer.id])
  return (
    <Modal title={customer.name} width={680} onClose={onClose} footer={<Btn look="primary" onClick={onClose}>Close</Btn>}>
      <div className="stack">
        {info && <div className="about"><dl><div><dt>Acct. no.</dt><dd>{info.client.accountNo}</dd></div><div><dt>Reward points</dt><dd>{count(info.points)}, worth {rs(info.pointsValue)}</dd></div><div><dt>Can still buy on credit</dt><dd>{rs(info.creditLeft)}</dd></div>{info.client.lastPurchase && <div><dt>Last purchase</dt><dd>{day(info.client.lastPurchase)}</dd></div>}</dl></div>}
        <div style={{ margin: '0 -22px' }}><Table rows={sales} loading={!sales && !error} error={error} rowKey={(s) => s.id} off={(s) => !!s.voided} empty="No sales at this store yet." cols={[
          { head: 'Receipt', cell: (s) => <><b>{s.receiptNo}</b><div className="sub">{dateTime(s.soldAt, catalog?.store.timeZone)}</div></> }, { head: 'Items', cell: (s) => <span className="small">{s.lines.slice(0, 3).map((l) => `${showQty(l.qty)} × ${l.description}`).join(', ')}{s.lines.length > 3 && ` and ${s.lines.length - 3} more`}</span> },
          { head: '', cell: (s) => (s.voided ? <Tag kind="bad">Void</Tag> : s.kind === 'return' && <Tag kind="warn">Return</Tag>) }, { head: 'Total', n: true, cell: (s) => money(s.total + s.rounding) }]} /></div>
      </div>
    </Modal>
  )
}

type Log = { id: string; number: number; name: string; company: string; phone: string; orderedAt: string; variantId: string; sku: string; description: string; unitPrice: number; qty: number; paid: boolean; receiptNo: string; note: string; onHand: number; customerId: string | null }

/** The Customer Order Log: goods that were not there when the customer asked. */
export function CustomerOrders({ chosen, onClose }: { chosen?: Good; onClose: () => void }) {
  const { catalog, shift } = useTill()
  const [rows, setRows] = useState<Log[]>()
  const [error, setError] = useState('')
  const [q, setQ] = useState('')
  const [making, setMaking] = useState(false)
  const run = useTry()
  const say = useToast()
  const load = () => api<Log[]>('/till/orders').then(setRows).catch((e) => setError(messageOf(e)))
  useEffect(() => { void load() }, [])
  // The goods came in and the customer is here: put them on the sale at the price that was agreed.
  const sell = (o: Log) => {
    const g = till.good(o.variantId)
    if (!g) { say('That item is no longer on sale.', true); return }
    const person = o.customerId ? catalog?.customers.find((c) => c.id === o.customerId) : undefined
    if (person && !till.state.cart.customer) till.setCustomer(person)
    // What was paid in advance costs nothing now. The server knows this order and checks it.
    till.add(g, o.qty, [], undefined, o.paid ? { orderId: o.id, typed: true, unitPrice: 0 } : { orderId: o.id })
    if (o.paid) say(`Already paid on ${o.receiptNo}, so it is free on this sale.`)
    onClose()
  }
  if (making && chosen) return <NewOrder good={chosen} onClose={() => setMaking(false)} onDone={() => { setMaking(false); void load() }} />
  const list = rows && best(rows, q, (o) => [o.name, o.company, o.phone, o.description, o.sku], [(o) => [o.name, o.company, o.description]], (o) => [o.name, o.company, o.phone, o.description, o.sku])
  return (
    <Modal title="Customer orders" width={860} onClose={onClose} footer={<><Btn disabled={!chosen} onClick={() => setMaking(true)}>{chosen ? `Order ${chosen.name} for a customer` : 'Put an item on the sale first to order it'}</Btn><span className="grow" /><Btn look="primary" onClick={onClose}>Close</Btn></>}>
      <div className="stack">
        <p className="muted">Goods that customers are waiting for.</p>
        <input className="input" data-first="" placeholder="Name, phone or item" aria-label="Find an order" value={q} onChange={(e) => setQ(e.target.value)} />
        {rows && list?.length === 0 ? <Empty>{q ? `Nothing matches “${q}”.` : 'Nobody is waiting for anything.'}</Empty> : <div style={{ margin: '0 -22px' }}><Table rows={list} loading={!rows && !error} error={error} rowKey={(o) => o.id} empty="" cols={[
          { head: 'Customer', cell: (o) => <><b>{o.name}</b><div className="sub">{o.phone}</div></> }, { head: 'Item', cell: (o) => <>{o.description}<div className="sub">{o.sku}{o.note && `, ${o.note}`}</div></> }, { head: 'Ordered', cell: (o) => dateTime(o.orderedAt, catalog?.store.timeZone) },
          { head: 'Quantity', n: true, cell: (o) => showQty(o.qty) }, { head: 'Price', n: true, cell: (o) => (o.paid ? <Tag kind="good">Paid</Tag> : money(o.unitPrice)) }, { head: 'In stock', n: true, cell: (o) => <span className={o.onHand >= o.qty ? '' : 'short'}>{showQty(o.onHand)}</span> },
          { head: '', n: true, cell: (o) => <span className="row"><Btn size="small" look="primary" disabled={!shift} onClick={() => sell(o)}>{o.paid ? 'Hand over' : 'Sell'}</Btn><Btn size="small" look="quiet" square aria-label={`Cancel the order of ${o.name}`} icon={<Trash2 size={16} />} onClick={async () => { if (await run(() => api(`/till/orders/${o.id}/cancel`, { method: 'POST' }), 'Order cancelled')) void load() }} /></span> }]} /></div>}
      </div>
    </Modal>
  )
}

function NewOrder({ good, onClose, onDone }: { good: Good; onClose: () => void; onDone: () => void }) {
  const { cart } = useTill()
  const [qty, setQty] = useState<number | null>(1000)
  const [name, setName] = useState(cart.customer?.name ?? '')
  const [phone, setPhone] = useState(cart.customer?.phone || cart.customer?.mobile || '')
  const [paid, setPaid] = useState(false)
  const [receiptNo, setReceipt] = useState('')
  const [note, setNote] = useState('')
  const say = useToast()
  return (
    <FormModal title={`Order ${good.name}`} action="Save order" width={460} onClose={onClose} disabled={!qty || qty <= 0 || !name.trim() || (paid && !receiptNo.trim())} save={async () => {
      await api('/till/orders', { body: { variantId: good.id, qty, customerId: cart.customer?.name === name ? cart.customer.id : null, name, phone, paid, receiptNo, note } }); say('Order saved'); onDone(); return 'stay' }}>
      <div className="grid2"><Field label="Customer"><input data-first="" maxLength={120} value={name} onChange={(e) => setName(e.target.value)} /></Field><Field label="Phone"><input inputMode="tel" maxLength={30} value={phone} onChange={(e) => setPhone(e.target.value)} /></Field></div>
      <Field label={`Quantity (${good.unit})`}><QtyBox value={qty} onChange={setQty} /></Field>
      <Field label="Note (optional)"><input maxLength={300} value={note} onChange={(e) => setNote(e.target.value)} /></Field>
      <Check checked={paid} onChange={setPaid}>It is already paid</Check>
      {paid && <Field label="Receipt number"><input value={receiptNo} onChange={(e) => setReceipt(e.target.value.toUpperCase())} /></Field>}
      <p className="muted small"><UserRoundPlus size={14} style={{ verticalAlign: -2 }} /> The goods stay on this list until they are sold to the customer.</p>
    </FormModal>
  )
}
