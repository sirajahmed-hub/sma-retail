import { useMemo, useState } from 'react'
import { ChartPie, FileText, Percent, Printer, Trash2, Undo2 } from 'lucide-react'
import { api, query, useApi } from '../lib/api'
import { addDays, count, dateTime, day, methodName, money, percent, plural, qty, rs } from '../lib/format'
import type { GridCol } from '../lib/grid'
import { useSearchParams } from '../lib/nav'
import { Btn, Check, Field, FormModal, Modal, MoneyBox, Notice, Seg, Table, usePrint, useToast, useTry } from '../lib/ui'
import { PaymentDialog, type Account } from './pay'
import { StoreField, useSession } from './session'
import { Letterhead, StatementDialog } from './statement'
import { allRows, Browse, CloseTool, commonTools, HelpBox, ListSheet, RecordWindow, saveCsv, useSheet, type Flagged, type Sheet } from './window'

// The INVOICES window: every sale on account, what is still owed on it, and its payments.

type Row = Flagged & {
  customerId: string; customer: { firstName: string; lastName: string; company: string; accountNo: string; number: number } | null; date: string; total: number; balance: number; receiptNo: string; discount: number; soldBy: string
  lastPaid: string | null; lastPaidAmount: number; penalty: number; tax1: number; tax2: number; shipTo: string; billTo: string; note: string; voided: boolean; store: string
}
type Full = {
  id: string; receiptNo: string; date: string; total: number; gross: number; discount: number; tax: number; rounding: number; onAccount: number; due: number; penalty: number; balance: number; billTo: string; shipTo: string; note: string; voided: boolean; voidReason: string; storeId: string; soldBy: string
  customer: { id: string; name: string; company: string; accountNo: string; phone: string; balance: number; address: string }; store: { name: string; address: string; phone: string; fax: string; taxNumber: string; timeZone: string; pricesIncludeTax: boolean }; business: string; header: string; footer: string
  lines: { id: string; sku: string; description: string; qty: number; unitPrice: number; discount: number; tax: number; taxBp: number; total: number; returned: number; epcs: string; serials: string | null }[]
  paidThen: { method: string; amount: number }[]; payments: { id: string; kind: string; amount: number; charge: number; method: string; date: string; note: string; by: string | null }[]; lateMonths: number; lateCharge: number
}
const kinds: Record<string, string> = { payment: 'Payment', refund: 'Refund', charge: 'Late charge', return: 'Return' }

const cols = (zone: string): GridCol<Row>[] => [
  { key: 'first', head: 'First Name', w: 120, cell: (r) => r.customer?.firstName }, { key: 'last', head: 'Last Name', w: 130, cell: (r) => r.customer?.lastName }, { key: 'company', head: 'Company', w: 180, cell: (r) => r.customer?.company }, { key: 'date', head: 'Invoice Date', w: 112, cell: (r) => day(r.date.slice(0, 10)) },
  { key: 'total', head: 'Total', w: 104, n: true, cell: (r) => money(r.total) }, { key: 'balance', head: 'Balance', w: 104, n: true, cell: (r) => (r.balance ? <b>{money(r.balance)}</b> : money(0)) }, { key: 'no', head: 'Invoice No.', w: 170, cell: (r) => <>{r.receiptNo}{r.voided && ' (deleted)'}</> },
  { key: 'account', head: 'Acct. No.', w: 90, cell: (r) => r.customer?.accountNo }, { key: 'discount', head: 'Discounted', w: 98, n: true, cell: (r) => (r.discount ? money(r.discount) : '') }, { key: 'staff', head: 'Sold By', w: 130, sort: false, cell: (r) => r.soldBy },
  { key: 'lastPaid', head: 'Last Paid', w: 110, cell: (r) => r.lastPaid && day(r.lastPaid.slice(0, 10)) }, { key: 'lastAmount', head: 'Last Amount', w: 104, n: true, cell: (r) => (r.lastPaidAmount ? money(r.lastPaidAmount) : '') }, { key: 'penalty', head: 'Penalty', w: 84, n: true, cell: (r) => (r.penalty ? money(r.penalty) : '') },
  { key: 'tax1', head: 'Tax 1', w: 84, n: true, sort: false, cell: (r) => (r.tax1 ? money(r.tax1) : '') }, { key: 'tax2', head: 'Tax 2', w: 84, n: true, sort: false, cell: (r) => (r.tax2 ? money(r.tax2) : '') }, { key: 'billTo', head: 'Bill To', w: 220, sort: false, cell: (r) => r.billTo.replaceAll('\n', ', ') }, { key: 'shipTo', head: 'Ship To', w: 200, sort: false, cell: (r) => r.shipTo.replaceAll('\n', ', ') },
  { key: 'note', head: 'Notes', w: 200, sort: false, cell: (r) => r.note }, { key: 'time', head: 'Time', w: 140, sort: false, cell: (r) => dateTime(r.date, zone) }, { key: 'store', head: 'Store', w: 140, sort: false, cell: (r) => r.store }]

type Tab = 'browse' | 'detail' | 'payment'
type Open = 'statement' | 'receivable' | 'stat' | 'delete' | 'refund' | 'head' | 'penalty' | 'help' | null

export default function Invoices() {
  const { can, store, zone, business, today } = useSession()
  const [params] = useSearchParams()
  const sheet = useMemo<Sheet<Row>>(() => ({ path: '/invoices', kind: 'invoices', cols: cols(zone), sort: 'date', desc: true, mayFlag: true, name: ['invoice', 'invoices'], front: { name: ['first', 'last'] }, extra: { storeId: store || undefined },
    by: [['', 'Anything'], ['no', 'Invoice no.'], ['name', 'Name'], ['company', 'Company'], ['account', 'Acct. no.']], show: [['', 'All invoices'], ['open', 'Only with a balance'], ['flagged', 'Only ticked'], ['off', 'Only deleted']] }), [store, zone])
  const [tab, setTab] = useState<Tab>('browse')
  const [open, setOpen] = useState<Open>(null)
  const s = useSheet<Row, { total: number; owed: number }>(sheet, { q: params.get('q') ?? '', show: params.get('show') ?? '' }, tab === 'browse' && !open)
  const here = s.current
  const { data, error, reload } = useApi<Full>(here && (tab !== 'browse' || open) ? '/invoices/' + here.id : null)
  const full = data?.id === here?.id ? data : undefined
  const changed = () => { reload(); s.reload() }
  const { print, paper } = usePrint()
  const run = useTry()
  const say = useToast()
  const common = commonTools(s, { locked: false, onFind: () => { setTab('browse'); setTimeout(() => document.querySelector<HTMLInputElement>('.look-for input')?.focus()) }, onHelp: () => setOpen('help') })
  const one = async (id: string) => { const f = await api<Full>('/invoices/' + id); return <InvoiceSheet key={id} x={f} /> }
  const flagged = async () => {
    const rows = await allRows<Row>('/invoices' + query({ show: 'flagged', storeId: store }), 100)
    if (!rows.length) { say('Tick some invoices first, with the box in front of each line in Browse.', true); return }
    const sheets = []
    for (const r of rows) sheets.push(await one(r.id))
    print(<>{sheets}</>)
  }
  const receivables = async () => {
    const rows = await allRows<Row>('/invoices' + query({ show: 'open', sort: 'last', storeId: store }))
    print(<ListSheet title={`${business}: Receivables`} sub={`${day(today)}. ${plural(rows.length, 'open invoice')}.`} rows={rows} cols={[['Name', (r) => [r.customer?.firstName, r.customer?.lastName].filter(Boolean).join(' ') || r.customer?.company], ['Acct. No.', (r) => r.customer?.accountNo], ['Invoice No.', (r) => r.receiptNo], ['Date', (r) => day(r.date.slice(0, 10))], ['Total', (r) => money(r.total), true], ['Balance', (r) => money(r.balance), true]]}
      foot={<tr><td colSpan={5}>Total owed</td><td className="n">{rs(rows.reduce((n, r) => n + r.balance, 0))}</td></tr>} />)
  }
  const csv = async () => { const rows = await allRows<Row>(s.path, 50_000); saveCsv('invoices.csv', ['Invoice No', 'Date', 'First Name', 'Last Name', 'Company', 'Acct No', 'Total', 'Balance', 'Penalty', 'Discounted', 'Sold By', 'Last Paid', 'Last Amount', 'Tax 1', 'Tax 2'], rows.map((r) => [r.receiptNo, r.date.slice(0, 10), r.customer?.firstName, r.customer?.lastName, r.customer?.company, r.customer?.accountNo, r.total / 100, r.balance / 100, r.penalty / 100, r.discount / 100, r.soldBy, r.lastPaid?.slice(0, 10), r.lastPaidAmount / 100, r.tax1 / 100, r.tax2 / 100])) }
  const mayDelete = can('void') && !!here && !here.voided
  return (
    <RecordWindow title="INVOICES" sub={tab !== 'browse' && here && `${here.receiptNo}${full ? `, ${full.customer.name}` : ''}`} tabs={[['browse', 'Browse'], ['detail', 'Detail', !here], ['payment', 'Payment', !here]]} tab={tab} onTab={setTab} nav={{ at: s.at, total: s.rows.total, go: s.setAt }} tools={[
      CloseTool(tab === 'browse' ? undefined : () => setTab('browse')),
      { text: 'Print', icon: <Printer size={19} />, off: !s.rows.total, menu: [['Current invoice', () => here && void run(async () => print(await one(here.id)))], ['Ticked invoices', () => void run(flagged)], ['Account statements', () => setOpen('statement')], ['Receivables', () => void run(receivables)], ['Save the list as a file (CSV)', () => void run(csv)]] },
      can('void') && { text: 'Delete', icon: <Trash2 size={19} />, off: !mayDelete, act: () => setOpen('delete'), title: 'Delete this invoice, or the ticked ones' },
      common.flags, common.find, common.sort, common.split,
      { text: 'Stat', icon: <ChartPie size={19} />, act: () => setOpen('stat'), title: 'How much is owed, and for how long' },
      can('settings') && { text: 'Head', icon: <FileText size={19} />, act: () => setOpen('head'), title: 'The lines at the top and bottom of a printed invoice' },
      can('money') && { text: 'Penalty', icon: <Percent size={19} />, off: !here || here.voided || here.balance <= 0, act: () => setOpen('penalty'), title: 'Add a late charge' },
      common.top, common.bott, common.help]}>
      {tab === 'browse' ? <Browse s={s} off={(r) => r.voided} onOpen={() => here && setTab('detail')} empty={s.find.q ? `Nothing matches “${s.find.q}”.` : s.show ? 'Nothing to show here.' : 'No invoices yet. A sale that is paid “On credit” at the till becomes one.'}
        foot={<span>Still owed <b className="num">{rs(s.rows.info?.owed ?? 0)}</b></span>} />
        : <div className="record">{error && <Notice kind="bad">{error}</Notice>}
          {!full ? !error && <div className="loading" /> : tab === 'detail'
            ? <Detail x={full} onPrint={() => print(<InvoiceSheet x={full} />)} onDelete={mayDelete ? () => setOpen('delete') : undefined} onRefund={can('money') && !full.voided ? () => setOpen('refund') : undefined} />
            : <Payment key={full.id + full.balance} x={full} may={can('money')} onDone={changed} onCharge={() => setOpen('penalty')} />}</div>}

      {open === 'statement' && <StatementDialog customer={tab !== 'browse' && full ? full.customer : undefined} onPrint={print} onClose={() => setOpen(null)} />}
      {open === 'stat' && <Status storeId={store} today={today} onClose={() => setOpen(null)} />}
      {open === 'head' && <Head onClose={() => setOpen(null)} />}
      {open === 'delete' && here && <DeleteDialog here={here} storeId={store} ticks={tab === 'browse'} onClose={() => setOpen(null)} onDone={() => { setTab('browse'); changed() }} />}
      {open === 'penalty' && (full ? <Penalty x={full} onClose={() => setOpen(null)} onDone={changed} /> : <Modal title="Penalty" width={420} onClose={() => setOpen(null)}><div className="loading" /></Modal>)}
      {open === 'refund' && full && <PaymentDialog title={`Refund on ${full.receiptNo}`} owed={0} reason action="Record refund" onClose={() => setOpen(null)} save={async (b) => { await api(`/invoices/${full.id}/refund`, { body: { ...b, reason: b.note } }); changed() }}><p className="muted small">For money a client paid on this invoice and gets back. For goods that come back, use Return at the till.</p></PaymentDialog>}
      {open === 'help' && <HelpBox title="Invoices" onClose={() => setOpen(null)}>
        <p>Every sale paid <b>On credit</b> at the till is here until it is paid, and afterwards too.</p><p><b>Payment</b> records money that came in. “Distribute this payment” pays the oldest invoices of that client first.</p>
        <p><b>Select</b>: tick the box in front of a line, then print the ticked invoices or a statement for each of those clients.</p><p><b>Penalty</b> adds a late charge. The rate and the days of grace are in Admin, Settings. A payment goes to the late charge first.</p>
        <p><b>Delete</b> takes an invoice off the list, or all ticked ones. The goods go back into stock and the client no longer owes the money. If something was paid on it, refund that first. <b>Select</b>, “Show only deleted” lists them.</p></HelpBox>}
      {paper}
    </RecordWindow>
  )
}

const Fact = ({ label, children }: { label: string; children: React.ReactNode }) => <div><dt>{label}</dt><dd>{children}</dd></div>

function Detail({ x, onPrint, onDelete, onRefund }: { x: Full; onPrint: () => void; onDelete?: () => void; onRefund?: () => void }) {
  const free = onDelete && x.payments.length === 0 && x.lines.every((l) => !l.returned)
  return (
    <div className="stack">
      {x.voided && <Notice kind="bad">This invoice was deleted. {x.voidReason}</Notice>}
      <div className="facts"><dl><Fact label="Invoice Number">{x.receiptNo}</Fact><Fact label="Account Number">{x.customer.accountNo}</Fact><Fact label="Date">{dateTime(x.date, x.store.timeZone)}</Fact><Fact label="Staff">{x.soldBy}</Fact><Fact label="Invoice Total">{rs(x.total + x.rounding)}</Fact><Fact label="Balance Due"><b>{rs(x.balance)}</b></Fact></dl>
        <div className="row wrap" style={{ marginTop: 10 }}><Btn icon={<Printer size={17} />} onClick={onPrint}>Print</Btn>{onRefund && <Btn icon={<Undo2 size={17} />} onClick={onRefund}>Refund</Btn>}{onDelete && <Btn icon={<Trash2 size={17} />} disabled={!free} title={free ? undefined : 'Something was already paid or returned on it.'} onClick={onDelete}>Delete invoice</Btn>}</div></div>
      <div className="grid2"><div className="about"><div className="label">Bill To</div><div style={{ whiteSpace: 'pre-line' }}>{x.billTo || x.customer.address || x.customer.name}</div></div><div className="about"><div className="label">Ship To</div><div style={{ whiteSpace: 'pre-line' }}>{x.shipTo || 'SAME'}</div></div></div>
      <section className="card"><Table all rows={x.lines} rowKey={(l) => l.id} empty="" cols={[
        { head: 'SKU', cell: (l) => <span className="mono">{l.sku}</span> }, { head: 'Description', cell: (l) => <>{l.description}{l.serials && <div className="sub">Serial {l.serials}</div>}{l.epcs && <div className="sub mono">EPC {l.epcs.split(',').join(', ')}</div>}</> }, { head: 'Quantity', n: true, cell: (l) => <>{qty(l.qty)}{l.returned > 0 && <div className="sub">{qty(l.returned)} returned</div>}</> },
        { head: 'Price Each', n: true, cell: (l) => money(l.unitPrice) }, { head: 'Discount', n: true, cell: (l) => (l.discount ? money(l.discount) : '') }, { head: 'Tax', n: true, cell: (l) => <>{money(l.tax)}<div className="sub">{percent(l.taxBp)}</div></> }, { head: 'Line Total', n: true, cell: (l) => money(l.total) }]} /></section>
      {x.note && <p className="muted">{x.note}</p>}
      <Payments x={x} />
    </div>
  )
}

function Payments({ x }: { x: Full }) {
  return <section className="card"><Table what={['payment', 'payments']} rows={x.payments} rowKey={(p) => p.id} empty="Nothing was paid on this invoice yet." cols={[{ head: 'Date', cell: (p) => day(p.date) }, { head: 'What', cell: (p) => <>{kinds[p.kind] ?? p.kind}{p.method && p.kind === 'payment' && `, ${(methodName[p.method] ?? p.method).toLowerCase()}`}<div className="sub">{[p.note, p.by].filter(Boolean).join(', ')}</div></> }, { head: 'To the late charge', n: true, cell: (p) => (p.charge ? money(p.charge) : '') }, { head: 'Amount', n: true, cell: (p) => money(p.amount) }]} /></section>
}

/** The Payment tab, with the same boxes: amount, method, date, and whether to spread it over the older invoices. */
function Payment({ x, may, onDone, onCharge }: { x: Full; may: boolean; onDone: () => void; onCharge: () => void }) {
  const { today } = useSession()
  const { data: accounts } = useApi<Account[]>(may ? '/money/accounts' : null)
  const [f, set] = useState({ amount: x.balance as number | null, method: 'cash', date: today, accountId: '', storeId: x.storeId, distribute: false, note: '' })
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const say = useToast()
  const put = (p: Partial<typeof f>) => set((o) => ({ ...o, ...p }))
  const here = accounts?.filter((a) => a.active && (!a.storeId || a.storeId === f.storeId)) ?? []
  const most = f.distribute ? x.customer.balance : x.balance
  const pay = async () => { setBusy(true); setError(''); try { await api(`/invoices/${x.id}/pay`, { body: f }); say('Payment recorded'); onDone() } catch (e) { setError(e instanceof Error ? e.message : String(e)) } finally { setBusy(false) } }
  return (
    <div className="stack">
      <div className="facts"><dl><Fact label="Client">{x.customer.name}</Fact><Fact label="Invoice Total">{rs(x.total + x.rounding)}</Fact><Fact label="Late charge">{rs(x.penalty)}</Fact><Fact label="Balance Due"><b>{rs(x.balance)}</b></Fact><Fact label="Owes on all invoices">{rs(x.customer.balance)}</Fact></dl></div>
      {x.lateCharge > 0 && may && <Notice kind="warn"><div className="row wrap between"><span>{plural(x.lateMonths, 'month')} overdue. A late charge of {rs(x.lateCharge)} can be added.</span><Btn size="small" onClick={onCharge}>Add it</Btn></div></Notice>}
      {may && !x.voided && x.customer.balance > 0 && <form className="card pad stack" onSubmit={(e) => { e.preventDefault(); if (f.amount && f.accountId) void pay() }}>
        <div className="grid3"><Field label="Amount" help={f.amount !== null && f.amount > most ? `They owe ${rs(most)}.` : undefined}><MoneyBox value={f.amount} onChange={(amount) => put({ amount })} /></Field>
          <Field label="Method"><select value={f.method} onChange={(e) => put({ method: e.target.value })}>{['cash', 'card', 'wallet', 'cheque', 'bank'].map((m) => <option key={m} value={m}>{methodName[m]}</option>)}</select></Field>
          <Field label="Date"><input type="date" max={addDays(today, 1)} value={f.date} onChange={(e) => put({ date: e.target.value })} /></Field>
          <StoreField value={f.storeId} onChange={(storeId) => put({ storeId, accountId: '' })} label="Received at" />
          <Field label="Into which account"><select value={f.accountId} onChange={(e) => put({ accountId: e.target.value })}><option value="">Choose an account</option>{here.map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}</select></Field>
          <Field label="Note (optional)"><input maxLength={120} placeholder="Cheque or slip number" value={f.note} onChange={(e) => put({ note: e.target.value })} /></Field></div>
        <Check checked={f.distribute} onChange={(distribute) => put({ distribute, amount: distribute ? x.customer.balance : x.balance })}>Distribute this payment over all their invoices, oldest first</Check>
        {error && <Notice kind="bad">{error}</Notice>}
        <div className="row wrap"><Btn look="pay" type="submit" busy={busy} disabled={!f.amount || !f.accountId || f.amount > most}>Enter payment</Btn><span className="muted small">This records money you received. It does not move any money itself.</span></div></form>}
      <Payments x={x} />
    </div>
  )
}

function Penalty({ x, onClose, onDone }: { x: Full; onClose: () => void; onDone: () => void }) {
  const [amount, setAmount] = useState<number | null>(x.lateCharge || null)
  const say = useToast()
  return (
    <FormModal title={`Late charge on ${x.receiptNo}`} action="Add late charge" width={440} disabled={!amount} onClose={onClose} save={async () => { await api(`/invoices/${x.id}/charge`, { body: { amount, note: x.lateMonths ? `${plural(x.lateMonths, 'month')} overdue` : '' } }); say('Late charge added'); onDone() }}>
      <p className="muted">{x.lateMonths ? `This invoice is ${plural(x.lateMonths, 'month')} overdue. You can change the amount.` : 'This invoice is not overdue by your settings. You can still type an amount.'}</p>
      <Field label="Late charge" help={`The balance is ${rs(x.balance)} now.`}><MoneyBox data-first="" value={amount} onChange={setAmount} /></Field>
    </FormModal>
  )
}

/** Deletes the marked invoice, or the ticked ones. With both, it asks which. */
function DeleteDialog({ here, storeId, ticks, onClose, onDone }: { here: Row; storeId: string; ticks: boolean; onClose: () => void; onDone: () => void }) {
  const { data, error } = useApi<{ total: number; rows: Row[] }>(ticks ? '/invoices' + query({ show: 'flagged', storeId, take: 100 }) : null)
  const [choice, setChoice] = useState<'one' | 'ticked' | null>(null)
  const [reason, setReason] = useState('')
  const say = useToast()
  if (ticks && !data) return <Modal title="Delete" width={480} onClose={onClose}>{error ? <Notice kind="bad">{error}</Notice> : <div className="loading" />}</Modal>
  const ticked = data?.rows ?? []
  const both = ticked.length > 0 && !(ticked.length === 1 && ticked[0].id === here.id)
  const use = both ? choice ?? 'ticked' : 'one'
  const rows = use === 'ticked' ? ticked : [here]
  const what = rows.length === 1 ? `invoice ${rows[0].receiptNo}` : plural(rows.length, 'invoice')
  return (
    <FormModal title={`Delete ${what}?`} action={rows.length === 1 ? 'Delete invoice' : `Delete ${plural(rows.length, 'invoice')}`} look="danger" width={480} disabled={!reason.trim()} onClose={onClose}
      save={async () => { await api('/invoices/delete', { body: { ids: rows.map((r) => r.id), reason } }); say(rows.length === 1 ? `${rows[0].receiptNo} deleted` : `${plural(rows.length, 'invoice')} deleted`); onDone() }}>
      {both && <Seg label="Which" value={use} onChange={setChoice} options={[['ticked', ticked.length === 1 ? 'The ticked one' : `The ${count(ticked.length)} ticked`], ['one', `Only ${here.receiptNo}`]]} />}
      <ul className="doomed">{rows.map((r) => <li key={r.id}><b>{r.receiptNo}</b><span>{[r.customer?.firstName, r.customer?.lastName].filter(Boolean).join(' ') || r.customer?.company}</span><span className="num">{rs(r.total)}</span></li>)}</ul>
      {use === 'ticked' && data!.total > 100 && <Notice kind="warn">These are the first 100 of {count(data!.total)}. Delete the rest after them.</Notice>}
      <p>The goods go back into stock and the client no longer owes the money. This cannot be undone.</p>
      <Field label="Reason"><input data-first="" maxLength={120} value={reason} onChange={(e) => setReason(e.target.value)} /></Field>
    </FormModal>
  )
}

/** Up to seven lines on top and two below, as in Retail Plus. */
function Head({ onClose }: { onClose: () => void }) {
  const { data, error } = useApi<{ key: string; value: string }[]>('/admin/settings')
  const [f, set] = useState<{ header: string; footer: string } | null>(null)
  const now = f ?? (data && { header: data.find((s) => s.key === 'invoice.header')?.value ?? '', footer: data.find((s) => s.key === 'invoice.footer')?.value ?? '' })
  const say = useToast()
  return (
    <FormModal title="Invoice header and footer" width={520} disabled={!f} onClose={onClose} save={async () => { await api('/admin/settings', { method: 'PUT', body: { 'invoice.header': f!.header, 'invoice.footer': f!.footer } }); say('Saved') }}>
      {error && <Notice kind="bad">{error}</Notice>}
      {!now ? <div className="loading" /> : <><Field label="Header, up to 7 lines" help="The first line is printed larger. Leave it empty to print the name and address of the store."><textarea className="input" data-first="" rows={7} value={now.header} onChange={(e) => set({ ...now, header: e.target.value })} /></Field>
        <Field label="Footer, up to 2 lines"><textarea className="input" rows={2} value={now.footer} onChange={(e) => set({ ...now, footer: e.target.value })} /></Field></>}
    </FormModal>
  )
}

/** Who owes how much for how long. */
function Status({ storeId, today, onClose }: { storeId: string; today: string; onClose: () => void }) {
  const { data, error } = useApi<{ total: number; owed: number; rows: Row[] }>('/invoices' + query({ show: 'open', storeId, take: 500, sort: 'date' }))
  const { data: all } = useApi<{ total: number }>('/invoices' + query({ storeId, take: 1 }))
  const age = (r: Row) => Math.floor((Date.parse(today) - Date.parse(r.date.slice(0, 10))) / 86_400_000)
  const groups: [string, (n: number) => boolean][] = [['Up to 30 days', (n) => n <= 30], ['31 to 60 days', (n) => n > 30 && n <= 60], ['61 to 90 days', (n) => n > 60 && n <= 90], ['More than 90 days', (n) => n > 90]]
  return (
    <Modal title="Status of the invoices" width={520} onClose={onClose} footer={<Btn look="primary" data-first="" onClick={onClose}>OK</Btn>}>
      {error && <Notice kind="bad">{error}</Notice>}
      {!data ? !error && <div className="loading" /> : <div className="stack"><p>{plural(all?.total ?? 0, 'invoice')} on file, {count(data.total)} with a balance. Still owed: <b>{rs(data.owed)}</b>.</p>
        <Table rows={groups.map(([text, fits]) => ({ text, list: data.rows.filter((r) => fits(age(r))) }))} rowKey={(g) => g.text} empty="" cols={[{ head: 'Age', cell: (g) => g.text }, { head: 'Invoices', n: true, cell: (g) => count(g.list.length) }, { head: 'Owed', n: true, cell: (g) => money(g.list.reduce((n, r) => n + r.balance, 0)) }]} />
        {data.total > data.rows.length && <p className="muted small">The table counts the {count(data.rows.length)} oldest open invoices.</p>}</div>}
    </Modal>
  )
}

/** The printed invoice. */
export function InvoiceSheet({ x }: { x: Full }) {
  const paid = x.payments.filter((p) => p.kind === 'payment').reduce((n, p) => n + p.amount, 0)
  return (
    <div className="sheet-print page-each"><Letterhead header={x.header} business={x.business} store={x.store} />
      <div className="two"><address><b>Bill to</b><br />{x.billTo || x.customer.address || x.customer.name}</address>{x.shipTo && <address><b>Ship to</b><br />{x.shipTo}</address>}<dl><dt>Invoice</dt><dd><b>{x.receiptNo}</b></dd><dt>Date</dt><dd>{day(x.date.slice(0, 10))}</dd><dt>Account no.</dt><dd>{x.customer.accountNo}</dd><dt>Sold by</dt><dd>{x.soldBy}</dd></dl></div>
      {x.voided && <h2>VOID</h2>}
      <table><thead><tr><th>SKU</th><th>Description</th><th className="n">Quantity</th><th className="n">Price Each</th><th className="n">Line Total</th></tr></thead>
        <tbody>{x.lines.map((l) => <tr key={l.id}><td>{l.sku}</td><td>{l.description}{l.serials && <small>Serial {l.serials}</small>}{l.discount > 0 && <small>Discount {money(l.discount)}</small>}</td><td className="n">{qty(l.qty)}</td><td className="n">{money(l.unitPrice)}</td><td className="n">{money(l.total)}</td></tr>)}</tbody>
        <tfoot><tr><td colSpan={4}>Subtotal</td><td className="n">{money(x.total - x.tax)}</td></tr><tr><td colSpan={4}>Taxes</td><td className="n">{money(x.tax)}</td></tr><tr className="sum"><td colSpan={4}>Total</td><td className="n">{rs(x.total + x.rounding)}</td></tr>
          {x.paidThen.map((p, i) => <tr key={i}><td colSpan={4}>Paid at the sale, {(methodName[p.method] ?? p.method).toLowerCase()}</td><td className="n">−{money(p.amount)}</td></tr>)}{paid > 0 && <tr><td colSpan={4}>Paid since</td><td className="n">−{money(paid)}</td></tr>}{x.penalty > 0 && <tr><td colSpan={4}>Late charge</td><td className="n">{money(x.penalty)}</td></tr>}
          <tr className="sum"><td colSpan={4}>Balance due</td><td className="n">{rs(x.balance)}</td></tr></tfoot></table>
      {x.note && <p>{x.note}</p>}{x.footer && <footer>{x.footer}</footer>}</div>
  )
}
