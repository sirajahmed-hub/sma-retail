import { useMemo, useState } from 'react'
import { Plus, Printer, RotateCcw, Trash2 } from 'lucide-react'
import { api, query, useApi } from '../lib/api'
import { ClientEntry, clientChanges, clientNamed, ClientPhones, ClientTerms, ClientWho, Group, LEVELS, PhotoBox, type Client } from '../lib/client'
import { count, dateTime, day, money, percent, plural, qty, rs } from '../lib/format'
import { Grid, unmarked, useRows, type GridCol } from '../lib/grid'
import { useSearchParams } from '../lib/nav'
import { ticksSaved } from '../lib/pick'
import { Btn, Field, FormModal, IntBox, MoneyBox, Notice, PercentBox, Seg, Table, Tag, usePrint, useToast, useTry } from '../lib/ui'
import { PaymentDialog } from './pay'
import { SaleDetail } from './Sales'
import { useSession } from './session'
import { StatementDialog } from './statement'
import { DeleteRows, SELECTING, allRows, Browse, CloseTool, commonTools, HelpBox, ListSheet, RecordWindow, SaveBar, saveCsv, useRecord, useSheet, type Flagged, type Sheet } from './window'

// The CLIENTS and SUPPLIERS windows. Both have the same columns in Retail Plus, so they are one window with two names.

type Party = Flagged & Required<Pick<Client, 'firstName' | 'lastName' | 'title' | 'company' | 'address1' | 'address2' | 'city' | 'state' | 'zip' | 'country' | 'phone' | 'ext' | 'fax' | 'mobile' | 'email' | 'website' | 'clientType' | 'accountNo' | 'discountBp'>> & {
  name: string; birthday: string | null; lastPurchase: string | null; lastMailing: string | null; creditLimit: number; active: boolean
  number?: number; exemptTax1?: boolean; exemptTax2?: boolean; priceLevel?: number; balance?: number; points?: number; expiry?: string; shipTo?: string // clients
  code?: string; items?: number; owed?: number // suppliers
}
type Full = Client & { id: string; name: string; active: boolean; balance?: number; lastPurchase: string | null
  entries?: { id: string; at: string; kind: string; amount: number; points: number; note: string }[]; sales?: { id: string; receiptNo: string; kind: string; soldAt: string; total: number; voided: boolean; items: number; due: number }[] }
const entryName: Record<string, string> = { sale: 'Bought on credit', payment: 'Paid', return: 'Return', void: 'Void', points: 'Points', adjust: 'Changed by hand', earn: 'Points earned', redeem: 'Points used', refund: 'Refund', charge: 'Late charge' }
const yes = (on?: boolean) => (on ? 'Yes' : '')
const levelName = (n = 1) => LEVELS.find(([l]) => l === n)?.[1] ?? ''

/** The name and address as they stand on an envelope. */
export const postal = (p: Pick<Party, 'title' | 'firstName' | 'lastName' | 'company' | 'address1' | 'address2' | 'city' | 'state' | 'zip' | 'country'>) =>
  [[p.title, p.firstName, p.lastName].filter(Boolean).join(' '), p.company, p.address1, p.address2, [[p.city, p.state].filter(Boolean).join(', '), p.zip].filter(Boolean).join(' '), p.country].filter(Boolean)

const base: GridCol<Party>[] = [
  { key: 'first', head: 'First Name', w: 130, cell: (c) => c.firstName }, { key: 'last', head: 'Last Name', w: 140, cell: (c) => c.lastName }, { key: 'company', head: 'Company', w: 180, cell: (c) => c.company }, { key: 'title', head: 'Title', w: 64, cell: (c) => c.title },
  { key: 'address', head: 'Address 1', w: 190, cell: (c) => c.address1 }, { key: 'address2', head: 'Address 2', w: 140, sort: false, cell: (c) => c.address2 }, { key: 'city', head: 'City', w: 110, cell: (c) => c.city }, { key: 'state', head: 'State', w: 100, cell: (c) => c.state }, { key: 'zip', head: 'Zip', w: 76, cell: (c) => c.zip }, { key: 'country', head: 'Country', w: 100, cell: (c) => c.country },
  { key: 'phone', head: 'Phone', w: 130, cell: (c) => c.phone }, { key: 'ext', head: 'Ext.', w: 56, sort: false, cell: (c) => c.ext }, { key: 'fax', head: 'Fax', w: 120, sort: false, cell: (c) => c.fax }, { key: 'mobile', head: 'Mobile', w: 130, cell: (c) => c.mobile },
  { key: 'email', head: 'Email', w: 190, cell: (c) => c.email }, { key: 'website', head: 'Web Site', w: 160, sort: false, cell: (c) => c.website }, { key: 'type', head: 'Type', w: 100, cell: (c) => c.clientType }, { key: 'birthday', head: 'Birthday', w: 110, cell: (c) => c.birthday && day(c.birthday) },
  { key: 'lastPurchase', head: 'Last Purchase', w: 122, cell: (c) => c.lastPurchase && day(c.lastPurchase) }, { key: 'lastMailing', head: 'Last Mailing', w: 116, cell: (c) => c.lastMailing && day(c.lastMailing) }, { key: 'account', head: 'Acct. No.', w: 100, cell: (c) => c.accountNo }, { key: 'discount', head: 'Discount', w: 88, n: true, cell: (c) => (c.discountBp ? percent(c.discountBp) : '') },
  { key: 'credit', head: 'Credit Limit', w: 110, n: true, cell: (c) => (c.creditLimit ? money(c.creditLimit) : '') },
]
const owes = (n?: number) => (n ? <b>{money(n)}</b> : '')
const clientCols: GridCol<Party>[] = [...base.slice(0, 3), { key: 'balance', head: 'Balance', w: 104, n: true, cell: (c) => owes(c.balance) }, ...base.slice(3), { key: 'level', head: 'Price Level', w: 100, cell: (c) => levelName(c.priceLevel) }, { key: 'points', head: 'Points', w: 80, n: true, cell: (c) => (c.points ? count(c.points) : '') },
  { key: 'expiry', head: 'Expiry', w: 74, sort: false, cell: (c) => c.expiry }, { key: 'x1', head: 'Tax 1 Exempt', w: 108, mid: true, sort: false, cell: (c) => yes(c.exemptTax1) }, { key: 'x2', head: 'Tax 2 Exempt', w: 108, mid: true, sort: false, cell: (c) => yes(c.exemptTax2) }, { key: 'shipTo', head: 'Ship To', w: 200, sort: false, cell: (c) => c.shipTo }]
const supplierCols: GridCol<Party>[] = [base[2], { key: 'number', head: 'Code', w: 90, cell: (c) => c.code }, base[0], base[1], { key: 'balance', head: 'You Owe', w: 104, n: true, cell: (c) => owes(c.owed) }, { key: 'items', head: 'Items', w: 68, n: true, cell: (c) => c.items || '' }, ...base.slice(3).filter((c) => c.key !== 'birthday')]

const CLIENTS = (mayFlag: boolean): Sheet<Party> => ({ path: '/clients', kind: 'clients', cols: clientCols, sort: 'last', mayFlag, name: ['client', 'clients'],
  by: [['', 'Anything'], ['last', 'Last name'], ['first', 'First name'], ['company', 'Company'], ['phone', 'Phone'], ['city', 'City'], ['account', 'Acct. no.']], show: [['', 'Everyone'], ['owing', 'Only who owe'], ['flagged', 'Only selected'], ['off', 'Only deleted']] })
const SUPPLIERS = (mayFlag: boolean): Sheet<Party> => ({ path: '/suppliers/browse', kind: 'suppliers', cols: supplierCols, sort: 'company', mayFlag, name: ['supplier', 'suppliers'],
  by: [['', 'Anything'], ['company', 'Company'], ['last', 'Last name'], ['phone', 'Phone'], ['city', 'City'], ['account', 'Acct. no.']], show: [['', 'Everyone'], ['owing', 'Only whom you owe'], ['flagged', 'Only selected'], ['off', 'Only deleted']] })

type Tab = 'browse' | 'detail' | 'history' | 'options' | 'items'
type Open = 'new' | 'del' | 'help' | 'labels' | 'statement' | null

export default function Clients() { return <Parties /> }
export function Suppliers() { return <Parties supplier /> }

function Parties({ supplier }: { supplier?: boolean }) {
  const { can, business, today } = useSession()
  const [params] = useSearchParams()
  const may = can(supplier ? 'purchasing' : 'customers')
  const sheet = useMemo(() => (supplier ? SUPPLIERS : CLIENTS)(may), [supplier, may])
  const s = useSheet<Party>(sheet, { q: params.get('q') ?? '', show: params.get('show') ?? '' })
  const [tab, setTab] = useState<Tab>('browse')
  const [open, setOpen] = useState<Open>(null)
  const path = supplier ? '/suppliers' : '/customers'
  const rec = useRecord<Full, Client>(path, s.current?.id, tab !== 'browse', (d) => ({ ...d, priceLevel: d.priceLevel ?? 1, points: d.points ?? 0, shipTo: d.shipTo ?? '', exemptTax1: !!d.exemptTax1, exemptTax2: !!d.exemptTax2 }))
  const { data: types, reload: newTypes } = useApi<string[]>(may ? path + '/types' : null)
  const { data: rates } = useApi<{ name: string; number: number; rateBp: number; active: boolean }[]>(supplier || !can('products', 'settings') ? null : '/tax-rates')
  const taxNames = [1, 2].map((n) => { const list = (rates ?? []).filter((r) => r.active && r.number === n && r.rateBp > 0).map((r) => r.name); return list.length ? `Tax ${n} (${list.join(', ')})` : `Tax ${n}` })
  const say = useToast()
  const run = useTry()
  const { print, paper } = usePrint()
  const go = (i: number) => { if (rec.dirty) say('Save or undo the changes first.', true); else s.setAt(i) }
  const here = s.current, what = supplier ? 'supplier' : 'client', gone = here ? !here.active : s.show === 'off'
  const chooseFirst = () => say(`Click a ${what} first.`, true)
  const common = commonTools(s, { locked: rec.dirty, onFind: () => { setTab('browse'); setTimeout(() => document.querySelector<HTMLInputElement>('.look-for input')?.focus()) }, onHelp: () => setOpen('help') })
  const save = async () => { if (await rec.save((now, before, id) => api(`${path}/${id}`, { method: 'PUT', body: clientChanges(now, before) }))) { say('Saved'); s.reload(); newTypes() } }
  /** The flagged ones, or everything found when none is flagged. */
  const chosen = async () => { const f = await allRows<Party>(sheet.path + query({ show: 'flagged', sort: s.order.sort })); return f.length ? f : allRows<Party>(s.path) }
  const list = async () => { const rows = await allRows<Party>(s.path); print(`${supplier ? 'Suppliers' : 'Clients'} ${today}`, <ListSheet title={`${business}: ${supplier ? 'Suppliers' : 'Clients'}`} sub={plural(rows.length, what)} rows={rows} cols={[
    ['Company', (r) => r.company], ['Name', (r) => [r.firstName, r.lastName].filter(Boolean).join(' ')], ['Phone', (r) => r.phone || r.mobile], ['City', (r) => r.city], ['Acct. No.', (r) => r.accountNo], [supplier ? 'You owe' : 'Balance', (r) => money((supplier ? r.owed : r.balance) ?? 0), true]]} />) }
  const csv = async () => {
    const rows = await allRows<Party>(s.path, 50_000)
    saveCsv(`${what}s.csv`, ['First Name', 'Last Name', 'Title', 'Company', 'Address 1', 'Address 2', 'City', 'State', 'Zip', 'Country', 'Phone', 'Ext', 'Fax', 'Mobile', 'Email', 'Web Site', 'Type', 'Birthday', 'Last Purchase', 'Acct No', 'Discount', 'Credit Limit', supplier ? 'You Owe' : 'Balance', ...(supplier ? ['Code'] : ['Price Level', 'Points', 'Ship To'])],
      rows.map((r) => [r.firstName, r.lastName, r.title, r.company, r.address1, r.address2, r.city, r.state, r.zip, r.country, r.phone, r.ext, r.fax, r.mobile, r.email, r.website, r.clientType, r.birthday, r.lastPurchase, r.accountNo, r.discountBp / 100, r.creditLimit / 100, ((supplier ? r.owed : r.balance) ?? 0) / 100, ...(supplier ? [r.code] : [levelName(r.priceLevel), r.points, r.shipTo])]))
  }
  const c = rec.now
  const tabs: [Tab, string, boolean?][] = [['browse', 'Browse'], ['detail', 'Detail', !here], ['history', 'History', !here], ['options', 'Options', !here], ...(supplier ? [['items', 'Items', !here] as [Tab, string, boolean]] : [])]
  return (
    <RecordWindow title={supplier ? 'SUPPLIERS' : 'CLIENTS'} sub={tab !== 'browse' && rec.data?.name} tabs={tabs} tab={tab} onTab={setTab} nav={{ at: s.at, total: s.rows.total, go }} tools={[
      CloseTool(tab === 'browse' ? undefined : () => setTab('browse')),
      { text: 'Print', icon: <Printer size={19} />, off: !s.rows.total, menu: [
        [`This ${what}`, () => !here ? chooseFirst() : void run(async () => { const f = await api<Full>(`${path}/${here.id}`); print(f.name, <PartySheet p={f} business={business} supplier={supplier} />) })], [`The ${what} list`, () => void run(list)], ['Address labels', () => setOpen('labels')], ['An envelope', () => !here ? chooseFirst() : print(`Envelope ${here.name}`, <div className="envelope"><small>{business}</small><address>{postal(here).map((l, i) => <div key={i}>{l}</div>)}</address></div>)],
        ...(supplier ? [] : [['Account statements', () => setOpen('statement')] as [string, () => void]]), ['Save the list as a file (CSV)', () => void run(csv)]] },
      common.flags, common.find, common.sort, common.split,
      may && { text: 'New', icon: <Plus size={19} />, act: () => setOpen('new') },
      may && { text: gone ? 'Put back' : 'Del', icon: gone ? <RotateCcw size={19} /> : <Trash2 size={19} />, off: (!here && !s.picked) || rec.dirty, act: () => void ticksSaved().then(() => setOpen('del')), title: gone ? `Put back the selected ${what}s` : `Delete the selected ${what}s` },
      common.top, common.bott, common.help]}>
      {tab === 'browse' ? <Browse s={{ ...s, setAt: go }} off={(r) => !r.active} onOpen={() => here && setTab('detail')} empty={s.find.q ? `Nobody matches “${s.find.q}”.` : s.show ? 'Nobody to show here.' : supplier ? 'No suppliers yet. Press New to add the first one.' : 'No clients yet. Press New to add the first one. The till can add them too.'}
        foot={(s.rows.info as { owed?: number } | undefined)?.owed ? <span>They owe <b className="num">{rs((s.rows.info as unknown as { owed: number }).owed)}</b></span> : null} />
        : <div className="record">
          {rec.error && !c && <Notice kind="bad">{rec.error}</Notice>}
          {!c ? !rec.error && <div className="loading" /> : <>
            {tab === 'detail' && <div className="client-entry"><ClientWho c={c} put={rec.put} types={types} off={!may} supplier={supplier} />
              <div className="stack"><ClientPhones c={c} put={rec.put} off={!may} /><fieldset className="bare grid2 tight" disabled={!may}><Field label="Birthday"><input type="date" value={c.birthday ?? ''} onChange={(e) => rec.put({ birthday: e.target.value || null })} /></Field><Field label="Acct. no."><input maxLength={20} value={c.accountNo} onChange={(e) => rec.put({ accountNo: e.target.value })} /></Field>
                {supplier && <Field label="Code"><input maxLength={20} value={c.code ?? ''} onChange={(e) => rec.put({ code: e.target.value })} /></Field>}<Field label="Last mailing"><input type="date" value={c.lastMailing ?? ''} onChange={(e) => rec.put({ lastMailing: e.target.value || null })} /></Field></fieldset>
                {here?.lastPurchase && <p className="muted small">Last purchase {day(here.lastPurchase)}</p>}{!here?.active && <Notice kind="warn">Deleted. The sales stay on record. Press “Put back” to use it again.</Notice>}</div></div>}
            {tab === 'history' && (supplier ? <SupplierHistory id={rec.id!} name={rec.data!.name} c={c} put={rec.put} may={may} onChanged={s.reload} /> : <ClientHistory full={rec.data!} c={c} put={rec.put} may={may} locked={rec.dirty} onChanged={() => { rec.reload(); s.reload() }} onStatement={() => setOpen('statement')} />)}
            {tab === 'options' && <div className="client-entry"><div className="stack">
              {supplier ? <fieldset className="bare grid2 tight" disabled={!may}><Field label="Discount they give you"><PercentBox value={c.discountBp} onChange={(n) => rec.put({ discountBp: n ?? 0 })} /></Field><Field label="Credit they give you"><MoneyBox value={c.creditLimit ?? 0} onChange={(n) => rec.put({ creditLimit: n ?? 0 })} /></Field></fieldset>
                : <><ClientTerms c={c} put={rec.put} off={!may} taxNames={taxNames} /><fieldset className="bare grid2 tight" disabled={!may}><Field label="Credit limit" help="0 means no buying on credit."><MoneyBox value={c.creditLimit ?? 0} onChange={(n) => rec.put({ creditLimit: n ?? 0 })} /></Field><Field label="Card expires (MM/YY)"><input maxLength={5} placeholder="08/27" value={c.expiry ?? ''} onChange={(e) => rec.put({ expiry: e.target.value })} /></Field></fieldset>
                  <Field label="Ship to" help="Used by the till when this client is on a sale."><textarea className="input" rows={3} maxLength={400} disabled={!may} value={c.shipTo} onChange={(e) => rec.put({ shipTo: e.target.value })} /></Field></>}
              </div><Group title="Photo"><PhotoBox value={c.picture ?? ''} what={rec.data!.name} onChange={may ? (picture) => rec.put({ picture }) : undefined} /></Group></div>}
            {tab === 'items' && <SupplierItems name={rec.data!.name} />}
          </>}
          <SaveBar dirty={rec.dirty} busy={rec.busy} error={c ? rec.error : ''} onSave={() => (c && clientNamed(c) ? void save() : say('A name or a company is needed.', true))} onUndo={rec.undo} />
        </div>}

      {open === 'new' && <ClientEntry office supplier={supplier} terms types={types} taxNames={taxNames} onClose={() => setOpen(null)} onSave={async (b) => { await api(path, { body: b }); const name = String(b.company || [b.firstName, b.lastName].filter(Boolean).join(' ')); say(`${name} added`); setOpen(null); setTab('browse'); s.setShow(''); s.look({ q: name, by: '' }); s.reload(); newTypes() }} />}
      {open === 'del' && <DeleteRows here={here} gone={gone} path={tab === 'browse' ? sheet.path : null} to={`/${what}s/active`} what={[what, what + 's']} name={(r) => r.name} cells={(r) => [r.phone || r.mobile, supplier ? (r.owed ? `You owe ${money(r.owed)}` : '') : r.balance ? `Owes ${money(r.balance)}` : '']}
        about={(gone) => (gone ? 'They can be used again, with everything as it was.' : 'They leave the lists and the tills. Everything already sold or paid stays on record, and you can put them back: press Select, then “Show only deleted”.')} onClose={() => setOpen(null)} onDone={() => { setTab('browse'); s.unmark(); s.reload(); rec.reload() }} />}
      {open === 'labels' && <MailLabels get={chosen} what={what} onPrint={print} onClose={() => setOpen(null)} />}
      {open === 'statement' && <StatementDialog customer={tab === 'browse' ? undefined : here && { id: here.id, name: here.name }} onPrint={print} onClose={() => setOpen(null)} />}
      {open === 'help' && <HelpBox title={supplier ? 'Suppliers' : 'Clients'} onClose={() => setOpen(null)}>
        <p><b>Browse</b> lists everybody. Click a heading to sort by it. Type in <b>Look For</b> to find someone. Press Enter or double-click to open them.</p>
        <p><b>Select</b>: yellow rows are selected. {SELECTING} Address labels{!supplier && ' and statements'}, in the Print menu, are then printed for the selected ones only.</p>
        <p><b>Detail</b> has the name and address, <b>History</b> what was bought and paid, and <b>Options</b> {supplier ? 'the discount they give you and a photo' : 'the price level, discount, tax and ship-to address'}.</p>
        <p><b>Del</b> takes somebody off the lists. Nothing that was sold is lost.</p></HelpBox>}
      {paper}
    </RecordWindow>
  )
}

/** One client or supplier on paper, with every field that is filled in. */
function PartySheet({ p, business, supplier }: { p: Full; business: string; supplier?: boolean }) {
  const rows: [string, string | number | null | undefined][] = [['Acct. no.', p.accountNo], ['Company', p.company], ['Name', [p.title, p.firstName, p.lastName].filter(Boolean).join(' ')], ['Address', postal({ ...p, title: '', firstName: '', lastName: '', company: '' }).join('\n')], ['Phone', [p.phone, p.ext && `ext. ${p.ext}`].filter(Boolean).join(' ')], ['Mobile', p.mobile], ['Fax', p.fax], ['Email', p.email], ['Web site', p.website], ['Type', p.clientType],
    ['Birthday', p.birthday && day(p.birthday)], ['Price level', supplier ? '' : levelName(p.priceLevel)], ['Usual discount', p.discountBp ? percent(p.discountBp) : ''], ['Credit limit', p.creditLimit ? rs(p.creditLimit) : ''], ['Balance', p.balance ? rs(p.balance) : ''], ['Reward points', p.points || ''], ['Ship to', p.shipTo], ['Notes', p.notes]]
  return <div className="sheet-print"><h1>{p.name}</h1><p>{business}</p><table><tbody>{rows.filter(([, v]) => v).map(([k, v]) => <tr key={k}><th style={{ width: 130, textAlign: 'left', verticalAlign: 'top' }}>{k}</th><td style={{ whiteSpace: 'pre-line' }}>{v}</td></tr>)}</tbody></table></div>
}

function MailLabels({ get, what, onPrint, onClose }: { get: () => Promise<Party[]>; what: string; onPrint: (name: string, x: React.ReactNode) => void; onClose: () => void }) {
  const [kind, setKind] = useState<'mail' | 'ship'>('mail')
  const [n, setN] = useState<number | null>(1)
  return (
    <FormModal title="Labels" action="Print" width={440} disabled={!n || n > 20} onClose={onClose} save={async () => {
      const rows = await get()
      onPrint('Address labels', <div className="mail-labels">{rows.flatMap((r) => Array.from({ length: n! }, (_, k) => <div key={r.id + k}>{(kind === 'ship' && r.shipTo ? r.shipTo.split('\n') : postal(r)).map((l, i) => <div key={i}>{l}</div>)}</div>))}</div>)
    }}>
      <p className="muted">Prints the selected {what}s. When none is selected, everyone in the list is printed. Each label is 66 × 34 mm.</p>
      {what === 'client' && <Seg label="Kind of label" value={kind} onChange={setKind} options={[['mail', 'Mailing labels'], ['ship', 'Shipping labels']]} />}
      <Field label="How many of each"><IntBox data-first="" value={n} onChange={setN} /></Field>
    </FormModal>
  )
}

const Figure = ({ label, value }: { label: string; value: string }) => <div><div className="label">{label}</div><div className="num" style={{ fontSize: '1.3rem', fontWeight: 700 }}>{value}</div></div>
const Notes = ({ c, put, may }: { c: Client; put: (p: Partial<Client>) => void; may: boolean }) => <Field label="Notes"><textarea className="input" rows={4} maxLength={2000} disabled={!may} value={c.notes ?? ''} onChange={(e) => put({ notes: e.target.value })} /></Field>

function ClientHistory({ full, c, put, may, locked, onChanged, onStatement }: { full: Full; c: Client; put: (p: Partial<Client>) => void; may: boolean; locked: boolean; onChanged: () => void; onStatement: () => void }) {
  const { can, zone } = useSession()
  const say = useToast()
  const [tab, setTab] = useState<'sales' | 'account'>('sales')
  const [open, setOpen] = useState<'pay' | 'points' | null>(null)
  const [way, setWay] = useState<'add' | 'take'>('add')
  const [n, setN] = useState<number | null>(null)
  const [reason, setReason] = useState('')
  const [sale, setSale] = useState<string | null>(null)
  const balance = full.balance ?? 0
  return (
    <div className="stack wide">
      <div className="figures"><Figure label="Balance due" value={rs(balance)} /><Figure label="Credit limit" value={rs(full.creditLimit ?? 0)} /><Figure label="Can still buy on credit" value={rs(Math.max(0, (full.creditLimit ?? 0) - balance))} /><Figure label="Reward points" value={count(full.points)} />
        <div className="row wrap">{can('money') && <Btn look="pay" disabled={locked || balance <= 0} onClick={() => setOpen('pay')}>Record a payment</Btn>}{may && <Btn disabled={locked} onClick={() => setOpen('points')}>Change points</Btn>}<Btn icon={<Printer size={17} />} onClick={onStatement}>Statement</Btn></div></div>
      <div><Seg label="Show" value={tab} onChange={setTab} options={[['sales', 'Invoices and purchases'], ['account', 'Credit and points']]} /></div>
      <section className="card">{tab === 'sales'
        ? <Table what={['sale', 'sales']} rows={full.sales} rowKey={(s) => s.id} off={(s) => s.voided} onRow={can('reports', 'review') ? (s) => setSale(s.id) : undefined} empty="No purchases yet." cols={[{ head: 'Invoice No.', cell: (s) => <b>{s.receiptNo}</b> }, { head: 'Date', cell: (s) => dateTime(s.soldAt, zone) }, { head: 'Items', n: true, cell: (s) => s.items }, { head: '', cell: (s) => (s.voided ? <Tag kind="bad">Void</Tag> : s.kind === 'return' && <Tag kind="info">Return</Tag>) }, { head: 'Total', n: true, cell: (s) => money(s.total) }, { head: 'Still owed', n: true, cell: (s) => (s.due ? <b>{money(s.due)}</b> : '') }]} />
        : <Table what={['entry', 'entries']} rows={full.entries} rowKey={(e) => e.id} empty="No credit or points yet." cols={[{ head: 'When', cell: (e) => dateTime(e.at, zone) }, { head: 'What', cell: (e) => <>{entryName[e.kind] ?? e.kind}<div className="sub">{e.note}</div></> }, { head: 'Points', n: true, cell: (e) => (e.points ? (e.points > 0 ? '+' : '') + e.points : '') }, { head: 'Owed', n: true, cell: (e) => (e.amount ? (e.amount > 0 ? '+' : '') + money(e.amount) : '') }]} />}</section>
      <Notes c={c} put={put} may={may} />
      {open === 'pay' && <PaymentDialog title={`Payment from ${full.name}`} owed={balance} how onClose={() => setOpen(null)} save={async (b) => { await api(`/customers/${full.id}/pay`, { body: b }); onChanged() }}><p className="muted small">It pays the oldest invoice first. To pay one certain invoice, open it in Invoices.</p></PaymentDialog>}
      {open === 'points' && <FormModal title="Change points" width={400} onClose={() => setOpen(null)} disabled={!n || !reason.trim()} save={async () => { await api(`/customers/${full.id}/points`, { body: { points: way === 'add' ? n : -n!, reason } }); say('Points changed'); setN(null); setReason(''); onChanged() }}>
        <Seg label="Direction" value={way} onChange={setWay} options={[['add', 'Add'], ['take', 'Take away']]} /><Field label="Points"><IntBox data-first value={n} onChange={setN} /></Field><Field label="Reason"><input value={reason} onChange={(e) => setReason(e.target.value)} /></Field></FormModal>}
      {sale && <SaleDetail id={sale} onOpen={setSale} onClose={() => setSale(null)} />}
    </div>
  )
}

function SupplierHistory({ id, name, c, put, may, onChanged }: { id: string; name: string; c: Client; put: (p: Partial<Client>) => void; may: boolean; onChanged: () => void }) {
  const { can, today } = useSession()
  const { data, loading, error, reload } = useApi<{ id: string; kind: string; reference: string; amount: number; date: string; due: string | null }[]>(`/suppliers/${id}/entries`)
  const { data: all, reload: again } = useApi<{ id: string; owed: number }[]>('/suppliers')
  const owed = all?.find((x) => x.id === id)?.owed ?? 0
  const [pay, setPay] = useState(false)
  return (
    <div className="stack wide">
      <div className="figures"><Figure label="You owe" value={rs(owed)} /><Figure label="Credit they give you" value={rs(c.creditLimit ?? 0)} /><div className="row">{can('money') && <Btn look="pay" disabled={owed <= 0} onClick={() => setPay(true)}>Record a payment</Btn>}</div></div>
      <section className="card"><Table what={['entry', 'entries']} rows={data} loading={loading} error={error} rowKey={(e) => e.id} empty="No invoices or payments yet." cols={[{ head: 'Date', cell: (e) => day(e.date) }, { head: 'What', cell: (e) => <>{e.kind === 'bill' ? 'Invoice' : 'Payment'} {e.reference}</> }, { head: 'Pay by', cell: (e) => e.due && <span style={e.due < today && owed > 0 ? { color: 'var(--red-ink)' } : undefined}>{day(e.due)}</span> }, { head: 'Amount', n: true, cell: (e) => money(e.amount) }]} /></section>
      <Notes c={c} put={put} may={may} />
      {pay && <PaymentDialog title={`Pay ${name}`} owed={owed} reference onClose={() => setPay(false)} save={async (b) => { await api(`/suppliers/${id}/pay`, { body: b }); reload(); again(); onChanged() }} />}
    </div>
  )
}

type Sold = { id: string; sku: string; name: string; label: string; supplierCode: string; onHand: number; onOrder: number; cost: number | null; price: number; dept: string }
function SupplierItems({ name }: { name: string }) {
  const { store } = useSession()
  const [at, setAt] = useState(unmarked())
  const rows = useRows<Sold>('/inventory' + query({ q: name, by: 'supplier', sort: 'code', storeId: store }))
  if (rows.error) return <Notice kind="bad">{rows.error}</Notice>
  return <Grid paged={['item', 'items']} label="Items they supply" at={at} onAt={setAt} count={rows.total} row={rows.row} need={rows.need} empty={rows.loading ? 'Looking…' : 'No items name this supplier yet. Choose the supplier in an item’s Detail tab.'} cols={[
    { key: 'code', head: 'SKU', w: 120, cell: (r) => <span className="mono">{r.sku}</span> }, { key: 'name', head: 'Description', w: 240, grow: true, cell: (r) => r.name }, { key: 'size', head: 'Size', w: 110, cell: (r) => r.label }, { key: 'their', head: 'Their Code', w: 120, cell: (r) => r.supplierCode }, { key: 'dept', head: 'Dept', w: 130, cell: (r) => r.dept },
    { key: 'cost', head: 'Cost', w: 90, n: true, cell: (r) => (r.cost === null ? '' : money(r.cost)) }, { key: 'price', head: 'Price', w: 90, n: true, cell: (r) => money(r.price) }, { key: 'stock', head: 'In Stock', w: 84, n: true, cell: (r) => qty(r.onHand) }, { key: 'order', head: 'On Order', w: 84, n: true, cell: (r) => (r.onOrder ? qty(r.onOrder) : '') }]} />
}
