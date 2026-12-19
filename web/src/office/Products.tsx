import { useState, type ReactNode } from 'react'
import { NavLink } from '../lib/nav'
import { Plus, Tags, Trash2 } from 'lucide-react'
import { api, useApi } from '../lib/api'
import { count, percent, rs } from '../lib/format'
import { Btn, Check, Confirm, Empty, Field, FormModal, IntBox, ItemPicker, itemName, MoneyBox, PercentBox, Seg, Table, Tag } from '../lib/ui'
import { CategorySelect, type Category } from './category'
import { useSession } from './session'

type Offer = { id: string; name: string; kind: string; scope: string; scopeId: string | null; scopeName: string | null; percentBp: number; amount: number; buyQty: number; getQty: number; minSpend: number; coupon: string | null; fromDate: string | null; toDate: string | null; days: number; storeId: string | null; active: boolean }

export default function Products({ children }: { children: ReactNode }) {
  const { can } = useSession()
  return (
    <div className="page">
      {can('products') && <div className="tabs no-print"><NavLink to="/products" end>Items</NavLink><NavLink to="/products/categories">Departments</NavLink><NavLink to="/products/offers">Offers</NavLink></div>}
      {children}
    </div>
  )
}

const COLOURS = ['#0d7470', '#257de0', '#8a5cd6', '#c8456f', '#d9622b', '#c98a00', '#5b8c2a', '#3f6f8f', '#7a6652']
export function Categories() {
  const { data, loading, error, reload } = useApi<Category[]>('/categories')
  const [edit, setEdit] = useState<Partial<Category> | null>(null)
  const [drop, setDrop] = useState<Category | null>(null)
  return (
    <>
      <div className="page-head"><div><h1>Departments</h1><p>Every item belongs to one. The cashier can find items by department.</p></div><Btn look="primary" icon={<Plus size={18} />} onClick={() => setEdit({ name: '', colour: COLOURS[0] })}>New department</Btn></div>
      <section className="card"><Table what={['department', 'departments']} rows={data} loading={loading} error={error} rowKey={(c) => c.id} onRow={setEdit} empty="No departments yet." cols={[
        { head: 'Department', cell: (c) => <span className="row"><i style={{ width: 16, height: 16, borderRadius: 5, background: c.colour, boxShadow: 'inset 0 1px 0 rgb(255 255 255 / .4)' }} /><span className="strong">{c.name}</span></span> },
        { head: 'Products', n: true, cell: (c) => count(c.products) }, { head: '', n: true, cell: (c) => <Btn look="quiet" size="small" square aria-label={`Delete ${c.name}`} icon={<Trash2 size={16} />} onClick={() => setDrop(c)} /> }]} /></section>
      {edit && <FormModal title={edit.id ? 'Department' : 'New department'} width={420} onClose={() => setEdit(null)} disabled={!edit.name?.trim()} save={async () => { await api('/categories' + (edit.id ? '/' + edit.id : ''), { method: edit.id ? 'PUT' : 'POST', body: { name: edit.name, colour: edit.colour } }); reload() }}>
        <Field label="Name"><input autoFocus data-first value={edit.name} onChange={(e) => setEdit({ ...edit, name: e.target.value })} /></Field>
        <div className="field"><span>Colour</span><div className="row wrap">{COLOURS.map((c) => <button key={c} type="button" aria-label={'Colour ' + c} aria-pressed={edit.colour === c} onClick={() => setEdit({ ...edit, colour: c })} style={{ width: 36, height: 36, borderRadius: 10, background: c, cursor: 'pointer', border: edit.colour === c ? '3px solid var(--ink)' : '1px solid rgb(0 0 0 / .2)', boxShadow: 'inset 0 1px 0 rgb(255 255 255 / .4)' }} />)}</div></div>
      </FormModal>}
      {drop && <Confirm title={`Delete ${drop.name}?`} action="Delete" onClose={() => setDrop(null)} onYes={async () => { await api('/categories/' + drop.id, { method: 'DELETE' }); reload() }}><p>A department with products in it cannot be deleted.</p></Confirm>}
    </>
  )
}

// ---------- offers ----------

const DAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat']
const offerText = (p: Offer) => (p.kind === 'percent' ? `${percent(p.percentBp)} off` : p.kind === 'amount' ? `${rs(p.amount)} off each` : p.kind === 'price' ? `${rs(p.amount)} each` : p.kind === 'bxgy' ? `Buy ${p.buyQty}, get ${p.getQty} free` : `${p.amount ? rs(p.amount) : percent(p.percentBp)} off when spending ${rs(p.minSpend)}`)

export function Offers() {
  const { stores, today } = useSession()
  const { data, loading, error, reload } = useApi<Offer[]>('/promotions')
  const [edit, setEdit] = useState<Offer | 'new' | null>(null)
  const state = (p: Offer) => (!p.active ? <Tag>Off</Tag> : p.toDate && p.toDate < today ? <Tag>Ended</Tag> : p.fromDate && p.fromDate > today ? <Tag kind="info">Starts later</Tag> : <Tag kind="good">Running</Tag>)
  return (
    <>
      <div className="page-head"><div><h1>Offers</h1><p>The till applies these by itself. A customer gets the best offer for each item, not several added together.</p></div><Btn look="primary" icon={<Plus size={18} />} onClick={() => setEdit('new')}>New offer</Btn></div>
      <section className="card"><Table what={['offer', 'offers']} rows={data} loading={loading} error={error} rowKey={(p) => p.id} onRow={setEdit} off={(p) => !p.active} empty={<Empty icon={<Tags size={34} strokeWidth={1.5} />}>No offers yet.</Empty>} cols={[
        { head: 'Offer', cell: (p) => <><span className="strong">{p.name}</span><div className="sub">{offerText(p)}</div></> },
        { head: 'On', cell: (p) => <>{p.scopeName ?? 'Everything'}{p.storeId && stores.length > 1 && <div className="sub">{stores.find((s) => s.id === p.storeId)?.name}</div>}</> },
        { head: 'When', cell: (p) => <>{p.fromDate || p.toDate ? `${p.fromDate ?? 'Any time'} to ${p.toDate ?? 'no end'}` : 'Always'}{p.days !== 127 && <div className="sub">{DAYS.filter((_, i) => p.days & (1 << i)).join(', ')}</div>}</> },
        { head: 'Coupon', cell: (p) => p.coupon && <Tag kind="info">{p.coupon}</Tag> }, { head: '', cell: state }]} /></section>
      {edit && <OfferEditor offer={edit === 'new' ? null : edit} onClose={() => setEdit(null)} onSaved={reload} />}
    </>
  )
}

function OfferEditor({ offer, onClose, onSaved }: { offer: Offer | null; onClose: () => void; onSaved: () => void }) {
  const { stores } = useSession()
  const { data: categories } = useApi<Category[]>('/categories')
  const [f, set] = useState(() => offer ?? { name: '', kind: 'percent', scope: 'all', scopeId: null as string | null, scopeName: null as string | null, percentBp: 0, amount: 0, buyQty: 2, getQty: 1, minSpend: 0, coupon: null as string | null, fromDate: null as string | null, toDate: null as string | null, days: 127, storeId: null as string | null, active: true })
  const [off, setOff] = useState<'percent' | 'amount'>(offer?.kind === 'spend' && offer.amount ? 'amount' : 'percent')
  const put = (p: Partial<typeof f>) => set({ ...f, ...p })
  const spend = f.kind === 'spend'
  return (
    <FormModal title={offer ? 'Offer' : 'New offer'} width={640} onClose={onClose} disabled={!f.name.trim()} save={async () => {
      await api('/promotions' + (offer ? '/' + offer.id : ''), { method: offer ? 'PUT' : 'POST', body: { ...f, percentBp: spend && off === 'amount' ? 0 : f.percentBp, amount: spend && off === 'percent' ? 0 : f.amount, scope: f.scope, scopeId: f.scope === 'all' ? null : f.scopeId } }); onSaved() }}>
      <div className="grid2">
        <Field label="Name" help="Printed on the receipt."><input autoFocus data-first value={f.name} onChange={(e) => put({ name: e.target.value })} /></Field>
        <Field label="Kind of offer"><select value={f.kind} onChange={(e) => put({ kind: e.target.value })}><option value="percent">Percent off</option><option value="amount">Rupees off each item</option><option value="price">A sale price</option><option value="bxgy">Buy some, get some free</option><option value="spend">Discount for spending enough</option></select></Field>
        {f.kind === 'percent' && <Field label="Percent off"><PercentBox value={f.percentBp || null} onChange={(n) => put({ percentBp: n ?? 0 })} /></Field>}
        {f.kind === 'amount' && <Field label="Rupees off each"><MoneyBox value={f.amount || null} onChange={(n) => put({ amount: n ?? 0 })} /></Field>}
        {f.kind === 'price' && <Field label="Price during the sale"><MoneyBox value={f.amount || null} onChange={(n) => put({ amount: n ?? 0 })} /></Field>}
        {f.kind === 'bxgy' && <><Field label="Buy"><IntBox value={f.buyQty} onChange={(n) => put({ buyQty: n ?? 0 })} /></Field><Field label="Get free" help="The cheapest items are the free ones."><IntBox value={f.getQty} onChange={(n) => put({ getQty: n ?? 0 })} /></Field></>}
        {spend && <><Field label="When spending at least"><MoneyBox value={f.minSpend || null} onChange={(n) => put({ minSpend: n ?? 0 })} /></Field>
          <div className="field"><span>Take off</span><div className="row"><Seg label="Discount type" value={off} onChange={setOff} options={[['percent', '%'], ['amount', 'Rs']]} />{off === 'percent' ? <PercentBox aria-label="Percent off" value={f.percentBp || null} onChange={(n) => put({ percentBp: n ?? 0 })} /> : <MoneyBox aria-label="Rupees off" value={f.amount || null} onChange={(n) => put({ amount: n ?? 0 })} />}</div></div></>}
        {!spend && <Field label="Applies to"><select value={f.scope} onChange={(e) => put({ scope: e.target.value, scopeId: e.target.value === 'category' ? categories?.[0]?.id ?? null : null, scopeName: null })}><option value="all">Everything</option><option value="category">One department</option><option value="variant">One product</option></select></Field>}
        {!spend && f.scope === 'category' && <Field label="Department"><CategorySelect value={f.scopeId ?? ''} onChange={(scopeId) => put({ scopeId })} categories={categories} /></Field>}
      </div>
      {!spend && f.scope === 'variant' && <div className="field"><span>Product: <b style={{ color: 'var(--ink)' }}>{f.scopeName ?? 'none chosen'}</b></span><ItemPicker onPick={(i) => put({ scopeId: i.id, scopeName: itemName(i) })} /></div>}
      <div className="grid2">
        <Field label="First day (optional)"><input type="date" value={f.fromDate ?? ''} onChange={(e) => put({ fromDate: e.target.value || null })} /></Field>
        <Field label="Last day (optional)"><input type="date" value={f.toDate ?? ''} onChange={(e) => put({ toDate: e.target.value || null })} /></Field>
        <Field label="Coupon code (optional)" help="If set, the offer works only with this code."><input value={f.coupon ?? ''} onChange={(e) => put({ coupon: e.target.value.toUpperCase() || null })} /></Field>
        {stores.length > 1 && <Field label="Store"><select value={f.storeId ?? ''} onChange={(e) => put({ storeId: e.target.value || null })}><option value="">All stores</option>{stores.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}</select></Field>}
      </div>
      <div className="field"><span>Days</span><div className="row wrap" style={{ gap: 6 }}>{DAYS.map((d, i) => { const on = !!(f.days & (1 << i)); return <Btn key={d} size="small" look={on ? 'primary' : undefined} aria-pressed={on} onClick={() => put({ days: f.days ^ (1 << i) })}>{d}</Btn> })}</div></div>
      <Check checked={f.active} onChange={(active) => put({ active })}>Offer is on</Check>
    </FormModal>
  )
}
