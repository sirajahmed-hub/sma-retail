import { useState, type ReactNode } from 'react'
import { api, query } from '../lib/api'
import { addDays, dateTime, day, money, rs } from '../lib/format'
import { Field, FormModal } from '../lib/ui'
import { useSession } from './session'

// Account statements: what somebody owed before, what happened in between, and what they owe now.

type Statements = {
  business: string; header: string; footer: string; store: { name: string; address: string; phone: string; timeZone: string }
  customers: { id: string; name: string; accountNo: string; address: string; phone: string; opening: number; entries: { at: string; kind: string; amount: number; note: string }[]; closing: number }[]
}
const what: Record<string, string> = { sale: 'Invoice', payment: 'Payment', return: 'Return', void: 'Void', refund: 'Refund', charge: 'Late charge', adjust: 'Change' }

/** The lines typed under "Head". The first one is larger, as in Retail Plus. Without any, the business and the store stand there. */
export function Letterhead({ header, business, store }: { header: string; business: string; store: { name: string; address: string; phone: string; fax?: string; taxNumber?: string } }) {
  const lines = header.split('\n').map((l) => l.trim())
  if (lines.some(Boolean)) return <header className="letterhead">{lines.map((l, i) => (i === 0 ? <h1 key={i}>{l}</h1> : <div key={i}>{l || '\u00a0'}</div>))}</header>
  return <header className="letterhead"><h1>{business}</h1><div>{store.name}</div><div style={{ whiteSpace: 'pre-line' }}>{store.address}</div>{store.phone && <div>Tel {store.phone}{store.fax && `, fax ${store.fax}`}</div>}{store.taxNumber && <div>Tax no. {store.taxNumber}</div>}</header>
}

export function StatementSheets({ data, from, to }: { data: Statements; from: string; to: string }) {
  return <>{data.customers.map((c) => {
    let balance = c.opening
    return (
      <div key={c.id} className="sheet-print page-each"><Letterhead header={data.header} business={data.business} store={data.store} />
        <div className="two"><address>{c.address || c.name}</address><dl><dt>Statement</dt><dd>{day(from)} to {day(to)}</dd><dt>Account no.</dt><dd>{c.accountNo}</dd></dl></div>
        <table><thead><tr><th>Date</th><th>What</th><th className="n">Charged</th><th className="n">Paid</th><th className="n">Balance</th></tr></thead>
          <tbody><tr><td>{day(from)}</td><td>Owed before</td><td /><td /><td className="n">{money(c.opening)}</td></tr>
            {c.entries.map((e, i) => { balance += e.amount; return <tr key={i}><td>{dateTime(e.at, data.store.timeZone)}</td><td>{what[e.kind] ?? e.kind} {e.note}</td><td className="n">{e.amount > 0 ? money(e.amount) : ''}</td><td className="n">{e.amount < 0 ? money(-e.amount) : ''}</td><td className="n">{money(balance)}</td></tr> })}</tbody>
          <tfoot><tr><td colSpan={4}>To pay</td><td className="n">{rs(c.closing)}</td></tr></tfoot></table>
        {data.footer && <footer>{data.footer}</footer>}</div>
    )
  })}</>
}

/** For one client, or for everyone with a flagged invoice. */
export function StatementDialog({ customer, onPrint, onClose }: { customer?: { id: string; name: string }; onPrint: (name: string, x: ReactNode) => void; onClose: () => void }) {
  const { today } = useSession()
  const [from, setFrom] = useState(addDays(today, -60))
  const [to, setTo] = useState(today)
  return (
    <FormModal title="Account statements" action="Print" width={460} disabled={!from || !to || from > to} onClose={onClose} save={async () => { const data = await api<Statements>('/invoices/statements' + query({ from, to, customerId: customer?.id })); onPrint(`${data.customers.length === 1 ? `Statement ${data.customers[0].name}` : 'Statements'} ${to}`, <StatementSheets data={data} from={from} to={to} />) }}>
      <p>{customer ? <>For <b>{customer.name}</b>.</> : <>One for each client with a <b>selected invoice</b>. Select them in the Invoices window first.</>}</p>
      <div className="grid2"><Field label="First day"><input data-first="" type="date" value={from} max={to} onChange={(e) => setFrom(e.target.value)} /></Field><Field label="Last day"><input type="date" value={to} min={from} onChange={(e) => setTo(e.target.value)} /></Field></div>
    </FormModal>
  )
}
