import { useState, type ReactNode } from 'react'
import { NavLink, useNavigate } from '../lib/nav'
import { Plus } from 'lucide-react'
import { api, query, useApi } from '../lib/api'
import { addDays, day, money, rs } from '../lib/format'
import { Btn, Check, Confirm, Field, FormModal, MoneyBox, Table, Tag, useToast } from '../lib/ui'
import type { Account } from './pay'
import { StoreField, useOneStore, useRange, useSession } from './session'

export default function Money({ children }: { children: ReactNode }) {
  return (
    <div className="page">
      <div className="tabs"><NavLink to="/money" end>Expenses and payments</NavLink><NavLink to="/money/owed">Who owes whom</NavLink><NavLink to="/money/accounts">Accounts</NavLink></div>
      {children}
    </div>
  )
}

type Entry = { id: string; kind: string; category: string; note: string; amount: number; date: string; account: string; by: string | null; reversed: boolean }
const CATEGORIES = ['Rent', 'Electricity', 'Wages', 'Transport', 'Repairs', 'Packaging', 'Internet and phone', 'Cleaning', 'Bank charges', 'Other']

export function Entries() {
  const { store, today } = useSession()
  const [range, picker] = useRange('month')
  const [kind, setKind] = useState('')
  const { data, loading, error, reload } = useApi<Entry[]>('/money/entries' + query({ ...range, storeId: store, kind }))
  const { data: accounts } = useApi<Account[]>('/money/accounts')
  const [add, setAdd] = useState(false)
  const [undo, setUndo] = useState<Entry | null>(null)
  const [storeId, setStoreId] = useOneStore()
  const [f, set] = useState({ accountId: '', category: 'Rent', note: '', amount: null as number | null, date: today })
  const say = useToast()
  const out = (data ?? []).filter((e) => e.kind === 'expense' || e.kind === 'reversal').reduce((s, e) => s + e.amount, 0)
  return (
    <>
      <div className="page-head"><div><h1>Expenses and payments</h1><p>{data ? `Expenses in this period: ${rs(-out)}` : '\u00a0'}</p></div><Btn look="primary" icon={<Plus size={18} />} onClick={() => { set({ ...f, amount: null, note: '', date: today }); setAdd(true) }}>Add an expense</Btn></div>
      <div className="filters">{picker}<select className="input" aria-label="Kind" value={kind} onChange={(e) => setKind(e.target.value)}><option value="">Everything</option><option value="expense">Expenses</option><option value="supplier">Supplier payments</option><option value="customer">Customer payments</option></select></div>
      <section className="card"><Table what={['entry', 'entries']} about={query({ ...range, storeId: store, kind })} rows={data} loading={loading} error={error} rowKey={(e) => e.id} off={(e) => e.reversed} empty="Nothing in this period." cols={[
        { head: 'Date', cell: (e) => day(e.date) }, { head: 'What', cell: (e) => <><span className="strong">{e.category}</span><div className="sub">{e.note}</div></> }, { head: 'Account', cell: (e) => <>{e.account}<div className="sub">{e.by}</div></> },
        { head: '', cell: (e) => (e.reversed ? <Tag>Reversed</Tag> : e.kind === 'reversal' ? <Tag>Reversal</Tag> : e.kind === 'expense' && <Btn size="small" look="quiet" onClick={() => setUndo(e)}>Reverse</Btn>) }, { head: 'Amount', n: true, cell: (e) => (e.amount > 0 ? '+' : '') + money(e.amount) }]} /></section>
      {add && <FormModal title="Add an expense" width={480} onClose={() => setAdd(false)} disabled={!f.amount || !f.accountId || !f.category.trim() || !storeId} save={async () => { await api('/money/expenses', { body: { ...f, storeId } }); say('Expense added'); reload() }}>
        <div className="grid2"><Field label="Amount"><MoneyBox autoFocus data-first value={f.amount} onChange={(amount) => set({ ...f, amount })} /></Field><Field label="Date"><input type="date" max={addDays(today, 1)} value={f.date} onChange={(e) => set({ ...f, date: e.target.value })} /></Field></div>
        <Field label="What for"><input list="expense-kinds" value={f.category} onChange={(e) => set({ ...f, category: e.target.value })} /></Field><datalist id="expense-kinds">{CATEGORIES.map((c) => <option key={c} value={c} />)}</datalist>
        <StoreField value={storeId} onChange={setStoreId} /><Field label="Paid from"><select value={f.accountId} onChange={(e) => set({ ...f, accountId: e.target.value })}><option value="">Choose an account</option>{accounts?.filter((a) => a.active && (!a.storeId || a.storeId === storeId)).map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}</select></Field>
        <Field label="Note (optional)"><input maxLength={200} value={f.note} onChange={(e) => set({ ...f, note: e.target.value })} /></Field></FormModal>}
      {undo && <Confirm title="Reverse this expense?" action="Reverse" onClose={() => setUndo(null)} onYes={async () => { await api(`/money/entries/${undo.id}/reverse`, { method: 'POST' }); say('Expense reversed'); reload() }}><p>{undo.category}, {rs(-undo.amount)}. Both the expense and its reversal stay on record.</p></Confirm>}
    </>
  )
}

export function Owed() {
  const { data, loading, error } = useApi<{ suppliers: { id: string; name: string; owed: number; nextDue: string | null }[]; customers: { id: string; name: string; phone: string; owed: number; creditLimit: number }[] }>('/money/dues')
  const go = useNavigate()
  const sum = (l?: { owed: number }[]) => rs((l ?? []).reduce((s, x) => s + x.owed, 0))
  return (
    <>
      <div className="page-head"><div><h1>Who owes whom</h1></div></div>
      <div className="grid2" style={{ gap: 18, alignItems: 'start' }}>
        <section className="card"><header><h2>Customers owe you</h2><span className="strong num">{sum(data?.customers)}</span></header><div style={{ marginTop: 8 }}><Table what={['customer', 'customers']} rows={data?.customers} loading={loading} error={error} rowKey={(c) => c.id} onRow={(c) => go('/customers' + query({ q: c.name }))} empty="Nobody owes you anything." cols={[{ head: 'Customer', cell: (c) => <>{c.name}<div className="sub">{c.phone}</div></> }, { head: 'Owes', n: true, cell: (c) => <>{c.owed > c.creditLimit && <Tag kind="warn">Over limit</Tag>} <b>{money(c.owed)}</b></> }]} /></div></section>
        <section className="card"><header><h2>You owe suppliers</h2><span className="strong num">{sum(data?.suppliers)}</span></header><div style={{ marginTop: 8 }}><Table what={['supplier', 'suppliers']} rows={data?.suppliers} loading={loading} rowKey={(s) => s.id} onRow={(s) => go('/suppliers' + query({ q: s.name }))} empty="You owe nothing." cols={[{ head: 'Supplier', cell: (s) => <>{s.name}{s.nextDue && <div className="sub">Latest invoice due {day(s.nextDue)}</div>}</> }, { head: 'Owed', n: true, cell: (s) => <b>{money(s.owed)}</b> }]} /></div></section>
      </div>
    </>
  )
}

const kinds: Record<string, string> = { cash: 'Cash', bank: 'Bank', wallet: 'Mobile wallet' }
export function Accounts() {
  const { stores } = useSession()
  const { data, loading, error, reload } = useApi<Account[]>('/money/accounts')
  const [edit, setEdit] = useState<Partial<Account> | null>(null)
  return (
    <>
      <div className="page-head"><div><h1>Accounts</h1><p>Where money is kept. Every expense and payment names one.</p></div><Btn look="primary" icon={<Plus size={18} />} onClick={() => setEdit({ name: '', kind: 'bank', storeId: null, active: true })}>New account</Btn></div>
      <section className="card"><Table what={['account', 'accounts']} rows={data} loading={loading} error={error} rowKey={(a) => a.id} onRow={setEdit} off={(a) => !a.active} empty="No accounts yet." cols={[{ head: 'Account', cell: (a) => <b>{a.name}</b> }, { head: 'Kind', cell: (a) => kinds[a.kind] }, { head: 'Store', cell: (a) => stores.find((s) => s.id === a.storeId)?.name ?? 'All stores' }, { head: '', cell: (a) => !a.active && <Tag>Off</Tag> }]} /></section>
      {edit && <FormModal title={edit.id ? 'Account' : 'New account'} width={420} onClose={() => setEdit(null)} disabled={!edit.name?.trim()} save={async () => { await api('/money/accounts' + (edit.id ? '/' + edit.id : ''), { method: edit.id ? 'PUT' : 'POST', body: { name: edit.name, kind: edit.kind, storeId: edit.storeId || null, active: edit.active } }); reload() }}>
        <Field label="Name" help="A short name is enough. Do not type full account numbers."><input autoFocus data-first value={edit.name} onChange={(e) => setEdit({ ...edit, name: e.target.value })} /></Field>
        <Field label="Kind"><select value={edit.kind} onChange={(e) => setEdit({ ...edit, kind: e.target.value })}>{Object.entries(kinds).map(([k, t]) => <option key={k} value={k}>{t}</option>)}</select></Field>
        <Field label="Store"><select value={edit.storeId ?? ''} onChange={(e) => setEdit({ ...edit, storeId: e.target.value || null })}><option value="">All stores</option>{stores.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}</select></Field>
        {edit.id && <Check checked={!!edit.active} onChange={(active) => setEdit({ ...edit, active })}>Still in use</Check>}</FormModal>}
    </>
  )
}
