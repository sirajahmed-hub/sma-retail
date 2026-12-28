import { useEffect, useMemo, useState, type ReactNode } from 'react'
import { ArrowLeft, Banknote, Check as CheckIcon, Coins, CreditCard, Delete, LogOut, Nfc, NotebookPen, Printer, RotateCcw, ScrollText, ShieldCheck, Smartphone, Trash2 } from 'lucide-react'
import { api, query, messageOf } from '../lib/api'
import { cleanCode, isReceiptNo } from '../lib/codes'
import { cleanEpc } from '../lib/epc'
import { count, dateTime, methodName, money, parseMoney, parseQty, percent, plural, qty as showQty, rs, time } from '../lib/format'
import { Btn, Check, Empty, Field, FormModal, Modal, MoneyBox, Notice, PercentBox, QtyBox, SearchBox, Seg, Tag, useToast, useTry } from '../lib/ui'
import { LEVELS } from '../lib/client'
import { cardName } from '../lib/format'
import { readerTrouble, till, useTill, type Approval, type Good, type Line, type Payment, type Sold } from './engine'

export function Keypad({ onKey }: { onKey: (k: string) => void }) {
  return (
    <div className="keypad">
      {['7', '8', '9', '4', '5', '6', '1', '2', '3', '.', '0'].map((k) => <Btn key={k} onClick={() => onKey(k)}>{k}</Btn>)}
      <Btn aria-label="Delete last digit" icon={<Delete size={22} />} onClick={() => onKey('back')} />
    </div>
  )
}
export const typeKey = (text: string, k: string) => (k === 'back' ? text.slice(0, -1) : k === '.' && text.includes('.') ? text : text + k)

// ---------- approval ----------

const permText: Record<string, string> = { discount: 'Give a discount', price: 'Change a price', return: 'Take a return', void: 'Void a sale', oversell: 'Sell without enough stock or past expiry', drawer: 'Move cash in or out of the drawer' }

export function ApprovalDialog({ permission, why, onDone, onClose }: { permission: string; why?: string; onDone: (a: Approval) => void; onClose: () => void }) {
  const [code, setCode] = useState('')
  const [pin, setPin] = useState('')
  return (
    <FormModal title="A supervisor must approve this" action="Approve" width={420} onClose={onClose} disabled={!code || pin.length < 6} save={async () => onDone(await till.approve(code, pin, permission))}>
      <Notice kind="warn">{why ?? permText[permission]}</Notice>
      <Field label="Supervisor's staff number"><input inputMode="numeric" autoComplete="off" autoFocus data-first value={code} onChange={(e) => setCode(e.target.value.trim())} /></Field>
      <Field label="PIN"><input type="password" inputMode="numeric" autoComplete="off" value={pin} onChange={(e) => setPin(e.target.value)} /></Field>
    </FormModal>
  )
}

/** Does something if the cashier may, or after a supervisor says yes. */
export function useApproval() {
  const [ask, setAsk] = useState<{ permission: string; why?: string; then: (a: Approval[]) => void } | null>(null)
  const need = (permission: string, then: (a: Approval[]) => void, why?: string) => {
    if (till.state.user?.perms.includes(permission)) then([])
    else setAsk({ permission, why, then })
  }
  return { need, dialog: ask && <ApprovalDialog permission={ask.permission} why={ask.why} onClose={() => setAsk(null)} onDone={(a) => { setAsk(null); ask.then([a]) }} /> }
}

// ---------- lines ----------

export function WeightDialog({ good, onClose, onDone }: { good: Good; onClose: () => void; onDone: (qty: number) => void }) {
  const [text, setText] = useState('')
  const q = parseQty(text)
  return (
    <FormModal title={good.name} action="Add to cart" width={380} onClose={onClose} disabled={!q || q <= 0} save={async () => onDone(q!)}>
      <div className="row between"><span className="muted">{rs(good.price)} for 1 {good.unit}</span><span className="strong num">{q ? rs(Math.round((good.price * q) / 1000)) : ''}</span></div>
      <input className="display" aria-label={`Weight in ${good.unit}`} inputMode="decimal" autoFocus data-first placeholder={`0.000 ${good.unit}`} value={text} onChange={(e) => setText(e.target.value)} />
      <Keypad onKey={(k) => setText((t) => typeKey(t, k))} />
    </FormModal>
  )
}

/** Item detail: everything about one line, and what may be changed on it. */
export function LineDialog({ line, good, onClose, onPieces }: { line: Line; good: Good; onClose: () => void; onPieces: () => void }) {
  const [q, setQ] = useState<number | null>(line.qty)
  const [price, setPrice] = useState<number | null>(line.unitPrice)
  const [kind, setKind] = useState<'percent' | 'amount'>(line.discountAmount ? 'amount' : 'percent')
  const [bp, setBp] = useState<number | null>(line.discountBp)
  const [amount, setAmount] = useState<number | null>(line.discountAmount)
  const [level, setLevel] = useState(line.level ?? 0)
  const [noTax, setNoTax] = useState(!!line.noTax)
  const [typed, setTyped] = useState(!!line.typed)
  const ap = useApproval()
  const [error, setError] = useState('')
  // What it costs by itself: the level that was chosen or earned, without the tax when there is none.
  const usual = (p: { level?: number; noTax?: boolean; qty?: number | null } = {}) => till.priceOf(good, { qty: p.qty ?? q ?? line.qty, level: (p.level ?? level) || undefined, noTax: p.noTax ?? noTax })
  const listed = usual()
  const follow = (p: { level?: number; noTax?: boolean; qty?: number | null }) => { if (!typed) setPrice(usual(p)) }
  const levels = LEVELS.filter(([n]) => n > 1 && good.levels[n - 1] > 0)
  const ok = q !== null && q > 0 && price !== null && price >= 0 && (good.byWeight || q % 1000 === 0)
  // The pieces on this line: the ones that were read or chosen, then the ones next in line, which is what the server writes on the sale.
  const pieces = good.serialized ? line.epcs.length : good.rfid && !good.byWeight ? Math.floor((q ?? line.qty) / 1000) : 0
  const next = useMemo(() => (good.serialized ? [] : till.nextEpcs(good, Math.min(pieces - line.epcs.length, 100))), [good, pieces, line.epcs])
  const epcs = [...line.epcs, ...next].slice(0, Math.max(pieces, line.epcs.length))
  // The window stays open, because a customer may give back several.
  const takeOff = (epc: string) => {
    till.dropPiece(line.id, epc)
    if (line.qty <= 1000) { onClose(); return }
    const left = Math.max(1000, (q ?? line.qty) - 1000)
    setQ(left); follow({ qty: left })
  }
  const save = () => {
    setError('')
    const discountBp = kind === 'percent' ? Math.min(bp ?? 0, 10000) : 0, discountAmount = kind === 'amount' ? amount ?? 0 : 0
    const byHand = typed && price !== listed
    const apply = (a: Approval[]) => { a.forEach((x) => till.addApproval(x)); till.change(line.id, { qty: q!, unitPrice: price!, discountBp, discountAmount, typed: byHand || undefined, level: level || undefined, noTax: noTax || undefined }); onClose() }
    const checks: [string, string][] = []
    // The customer's own level and what the quantity earns need no approval. A level picked by hand, a typed price or no tax does.
    const own = till.priceOf(good, { qty: q!, noTax })
    if ((byHand ? price !== line.unitPrice : listed !== own && level !== (line.level ?? 0)) && !till.can('price')) checks.push(['price', `Change the price of ${good.name} from ${rs(own)} to ${rs(price!)}`])
    else if (noTax && !line.noTax && !till.can('price')) checks.push(['price', `Sell ${good.name} without tax`])
    if ((discountBp > line.discountBp || discountAmount > line.discountAmount) && !till.can('discount')) checks.push(['discount', `Give a discount on ${good.name}`])
    if (q! > line.qty) { const p = till.problem(good, q! - line.qty); if (p?.kind === 'tax') { setError(p.text); return } if (p) checks.push(['oversell', p.text]) }
    const next = (got: Approval[]) => { const c = checks.shift(); if (c) ap.need(c[0], (a) => next([...got, ...a]), c[1]); else apply(got) }
    next([])
  }
  return (
    <Modal title="Item detail" width={520} onClose={onClose}
      footer={<><Btn look="quiet" icon={<Trash2 size={18} />} onClick={() => { till.remove(line.id); onClose() }}>Delete line</Btn><span className="grow" /><Btn onClick={onClose}>Cancel</Btn><Btn look="primary" disabled={!ok} onClick={save}>Accept</Btn></>}>
      <form className="stack" onSubmit={(e) => { e.preventDefault(); if (ok) save() }}>
        <div className="about"><h3>{good.label ? `${good.name}, ${good.label}` : good.name}</h3>
          <dl><div><dt>SKU</dt><dd className="mono">{good.sku}</dd></div><div><dt>Department</dt><dd>{good.dept}</dd></div><div><dt>In stock</dt><dd>{good.service ? 'Service' : `${showQty(till.available(good) + line.qty)} ${good.unit}`}</dd></div>{good.bin && <div><dt>Place</dt><dd>{good.bin}</dd></div>}
            {pieces > 0 && <div className="epcs"><dt>{pieces === 1 ? 'EPC' : `EPCs of these ${count(pieces)} pieces`}</dt><dd className="mono">{epcs.map((e) => <div key={e}>{e}</div>)}{epcs.length < pieces && <div className="muted">{epcs.length ? `and ${count(pieces - epcs.length)} more` : 'Not read yet'}</div>}</dd></div>}</dl>
          {good.notes && <p className="note">{good.notes}</p>}</div>
        {levels.length > 0 && <div className="field"><span>Price level</span><Seg label="Price level" value={String(level)} onChange={(v) => { const n = Number(v); setLevel(n); setTyped(false); setPrice(usual({ level: n })) }} options={[['0', 'Automatic'], ['1', `Regular ${money(good.price)}`], ...levels.map(([n, text]): [string, string] => [String(n), `${text} ${money(good.levels[n - 1])}`])]} /></div>}
        <div className="grid2">
          <Field label={good.byWeight ? `Weight (${good.unit})` : 'Quantity'} help={good.serialized && line.epcs.length ? 'One for each serial number below' : undefined}><QtyBox autoFocus data-first disabled={good.serialized && line.epcs.length > 0} value={q} onChange={(n) => { setQ(n); if (n) follow({ qty: n }) }} /></Field>
          <Field label="Price each" help={typed && price !== listed ? `Usual price ${rs(listed)}` : undefined}><MoneyBox value={price} onChange={(n) => { setPrice(n); setTyped(true) }} /></Field>
        </div>
        {typed && price !== listed && <div><Btn size="small" onClick={() => { setTyped(false); setPrice(listed) }}>Use the usual price</Btn></div>}
        {!!good.taxBp && <Check checked={noTax} onChange={(v) => { setNoTax(v); follow({ noTax: v }) }}>No tax on this line</Check>}
        {line.labelTotal !== undefined && <Notice>The scale label says {rs(line.labelTotal)}. Changing the weight or the price works the total out again.</Notice>}
        <div className="field"><span>Discount on this line</span>
          <div className="row"><Seg label="Discount type" value={kind} onChange={setKind} options={[['percent', 'Percent'], ['amount', 'Rupees']]} />
            {kind === 'percent' ? <PercentBox aria-label="Percent off" value={bp} onChange={setBp} /> : <MoneyBox aria-label="Rupees off" value={amount} onChange={setAmount} />}</div>
        </div>
        {(good.rfid || good.serialized) && <div className="field"><span>{good.serialized ? 'Serial numbers' : 'EPCs'} on this line</span>
          {line.epcs.length > 0 && <div className="pieces">{line.epcs.map((e) => <div key={e}><span className="grow">{till.serialOf(e) && <b>{till.serialOf(e)}</b>}<span className="mono muted">{e}</span></span><Btn look="quiet" size="small" square title="Take this piece off the sale" aria-label={`Take off ${till.serialOf(e) || e}`} icon={<Trash2 size={16} />} onClick={() => takeOff(e)} /></div>)}</div>}
          {!good.serialized && line.epcs.length < pieces && <span className="small muted">{next.length ? `${next.length === 1 ? 'The EPC above is the next one in stock and goes' : 'The EPCs above are the next ones in stock and go'} with this sale. For another piece, read its tag or choose it from the list.` : `${count(pieces - line.epcs.length)} without an EPC. Pass them over the reader, or choose them from the list.`}</span>}
          <div><Btn size="small" icon={<Nfc size={16} />} onClick={onPieces}>{good.serialized ? 'Add another serial number' : 'Choose from the list'}</Btn></div></div>}
        {error && <Notice kind="bad">{error}</Notice>}
        <button type="submit" hidden />
      </form>
      {ap.dialog}
    </Modal>
  )
}

/** Asks which single piece is sold: by its tag, its serial number, or from the list. */
export function PiecesDialog({ title, good, serial, onClose, onPick }: { title: string; good?: Good; serial?: string; onClose: () => void; onPick: (epc: string) => void }) {
  const { stock, cart } = useTill()
  const [q, setQ] = useState('')
  const all = useMemo(() => till.pieces({ good, serial }, 2000), [good, serial, stock, cart])
  const t = q.trim().toUpperCase(), part = t.replace(/[\s:-]/g, '')
  const list = t ? all.filter((p) => p.serial.includes(t) || (part && p.epc.includes(part))) : all
  const enter = () => {
    const epc = cleanEpc(q), hit = all.find((p) => p.epc === epc || (p.serial && p.serial === cleanCode(q))) ?? (list.length === 1 ? list[0] : undefined)
    if (hit) onPick(hit.epc)
    else if (epc) onPick(epc) // a tag this till has not heard of yet: the server knows
  }
  return (
    <Modal title={title} width={560} onClose={onClose}>
      <form className="stack" onSubmit={(e) => { e.preventDefault(); enter() }}>
        <SearchBox autoFocus data-first value={q} onChange={setQ} placeholder="Scan its tag or barcode, or type its serial number" />
        <div className="pieces pick-piece">{list.slice(0, 100).map((p) => <button key={p.epc} type="button" onClick={() => onPick(p.epc)}><span className="grow">{p.serial && <b>{p.serial}</b>}<span className="mono muted">{p.epc}</span></span>{!good && <span className="small">{p.good.name}</span>}</button>)}</div>
        {list.length === 0 && <p className="muted">{all.length === 0 ? 'There are no more pieces in stock.' : `Nothing matches “${q}”.`}</p>}
        {list.length > 100 && <p className="muted small">The first 100 of {list.length}. Type more to narrow it down.</p>}
      </form>
    </Modal>
  )
}

/** Takes one or both taxes off the whole sale, as the Taxes key of Retail Plus did. */
export function TaxDialog({ onClose }: { onClose: () => void }) {
  const { cart, catalog } = useTill()
  const [off, setOff] = useState<number[]>(cart.noTax ?? [])
  const ap = useApproval()
  const names = (n: number) => (catalog?.taxRates ?? []).filter((r) => (r.number ?? 1) === n && r.rateBp > 0).map((r) => `${r.name} ${percent(r.rateBp)}`).join(', ')
  const apply = (a: Approval[]) => { a.forEach((x) => till.addApproval(x)); till.edit({ noTax: off }); onClose() }
  const own = [...(cart.customer?.exemptTax1 ? [1] : []), ...(cart.customer?.exemptTax2 ? [2] : [])]
  return (
    <Modal title="Taxes" width={440} onClose={onClose} footer={<><Btn onClick={onClose}>Cancel</Btn><Btn look="primary" data-first="" onClick={() => (off.some((n) => !own.includes(n) && !cart.noTax?.includes(n)) ? ap.need('price', apply, 'Sell without tax') : apply([]))}>OK</Btn></>}>
      <div className="stack"><p className="muted">Untick a tax to leave it off this sale.</p>{[1, 2].filter((n) => names(n)).map((n) => <Check key={n} checked={!off.includes(n)} onChange={(on) => setOff(on ? off.filter((x) => x !== n) : [...off, n])}>Tax {n}: {names(n)}</Check>)}</div>
      {ap.dialog}
    </Modal>
  )
}

export function CartDiscountDialog({ coupon: couponFirst, onClose }: { coupon?: boolean; onClose: () => void }) {
  const { cart } = useTill()
  const [kind, setKind] = useState<'percent' | 'amount'>(cart.cartDiscountAmount ? 'amount' : 'percent')
  const [bp, setBp] = useState<number | null>(cart.cartDiscountBp)
  const [amount, setAmount] = useState<number | null>(cart.cartDiscountAmount)
  const [coupon, setCoupon] = useState(cart.coupon)
  const ap = useApproval()
  const known = till.state.catalog?.promotions.some((p) => p.coupon && p.coupon.toUpperCase() === coupon.trim().toUpperCase())
  const save = () => {
    const d = { cartDiscountBp: kind === 'percent' ? Math.min(bp ?? 0, 10000) : 0, cartDiscountAmount: kind === 'amount' ? amount ?? 0 : 0, coupon: coupon.trim().toUpperCase() }
    const apply = (a: Approval[]) => { a.forEach((x) => till.addApproval(x)); till.edit(d); onClose() }
    if ((d.cartDiscountBp > cart.cartDiscountBp || d.cartDiscountAmount > cart.cartDiscountAmount) && !till.can('discount')) ap.need('discount', apply, 'Give a discount on the whole sale')
    else apply([])
  }
  return (
    <Modal title={couponFirst ? 'Coupon' : 'Discount'} width={440} onClose={onClose} footer={<><Btn onClick={onClose}>Cancel</Btn><Btn look="primary" disabled={!!coupon.trim() && !known} onClick={save}>Apply</Btn></>}>
      <form className="stack" onSubmit={(e) => { e.preventDefault(); if (!coupon.trim() || known) save() }}>
        {couponFirst ? <Field label="Coupon code" help={coupon.trim() && !known ? 'There is no offer running with that code.' : undefined}><input autoFocus data-first autoComplete="off" value={coupon} onChange={(e) => setCoupon(e.target.value)} style={{ textTransform: 'uppercase' }} /></Field>
          : <><div className="field"><span>Discount on the whole sale</span>
          <div className="row"><Seg label="Discount type" value={kind} onChange={setKind} options={[['percent', 'Percent'], ['amount', 'Rupees']]} />
            {kind === 'percent' ? <PercentBox data-first="" aria-label="Percent off" value={bp} onChange={setBp} /> : <MoneyBox data-first="" aria-label="Rupees off" value={amount} onChange={setAmount} />}</div>
        </div>{!!cart.usualBp && <p className="muted small">{cart.customer?.name} always gets {percent(cart.usualBp)}.</p>}</>}
        <button type="submit" hidden />
      </form>
      {ap.dialog}
    </Modal>
  )
}

// ---------- payment ----------

const icons: Record<string, ReactNode> = { cash: <Banknote size={24} />, card: <CreditCard size={24} />, cheque: <ScrollText size={24} />, wallet: <Smartphone size={24} />, account: <NotebookPen size={24} />, points: <Coins size={24} /> }

export function PayDialog({ onClose, onDone }: { onClose: () => void; onDone: (s: Sold) => void }) {
  const { cart, catalog, online, user } = useTill()
  const total = till.priced().total
  const [others, setOthers] = useState<Payment[]>([])
  const [method, setMethod] = useState('cash')
  const [text, setText] = useState('')
  const [ref, setRef] = useState('')
  const [card, setCard] = useState('')
  const [info, setInfo] = useState<{ points: number; pointsValue: number; creditLeft: number } | null>(null)
  const [error, setError] = useState('')
  const server = online && !user?.offline
  useEffect(() => { if (cart.customer && server) api<typeof info>('/till/customers/' + cart.customer.id).then(setInfo).catch(() => setInfo(null)) }, [cart.customer, server])
  const s = catalog!.settings
  const { left, rounding, due } = till.cashDue(total, others)
  const typed = text === '' ? null : parseMoney(text)
  const cash = method === 'cash'
  const used = (m: string) => others.filter((p) => p.method === m).reduce((a, p) => a + p.amount, 0)
  const limit = method === 'account' ? (info?.creditLeft ?? 0) - used('account') : method === 'points' ? (info?.pointsValue ?? 0) - used('points') : Infinity
  const amount = typed ?? (cash ? due : Math.min(left, limit))
  const change = cash ? amount - due : 0
  const methods = ['cash', ...(s.card ? ['card'] : []), ...(s.wallet ? ['wallet'] : []), ...(s.cheque ? ['cheque'] : []), ...(s.account && cart.customer ? ['account'] : []), ...(cart.customer ? ['points'] : [])]
  const blocked = !server && (method === 'account' || method === 'points')
  const tooMuch = !cash && amount > Math.min(left, limit)
  const bad = (text !== '' && typed === null) || amount < 0 || (amount === 0 && left > 0 && due > 0) || blocked || tooMuch
  const finishes = cash ? amount >= due : amount === left
  // Sensible notes to hand over: the exact amount, then the next round figures.
  const notes = [...new Set([due, ...[10000, 50000, 100000, 500000].map((n) => Math.ceil(due / n) * n)])].filter((n) => n >= due && n > 0).slice(0, 5)

  const this1 = (n: number): Payment => ({ method, amount: n, reference: ref.trim() || undefined, card: method === 'card' && card ? card : undefined })
  const pay = async () => {
    setError('')
    if (bad) return
    if (!finishes) {
      setOthers([...others, this1(amount)]); setText(''); setRef(''); setCard(''); setMethod('cash')
      return
    }
    const payments = [...others, ...(amount > 0 && (cash ? due : amount) > 0 ? [this1(cash ? due : amount)] : [])]
    // Two cash payments are one payment made in two goes.
    const merged = payments.reduce<Payment[]>((a, p) => { const same = p.method === 'cash' ? a.find((x) => x.method === 'cash') : undefined; if (same) same.amount += p.amount; else a.push({ ...p }); return a }, [])
    const inCash = merged.find((p) => p.method === 'cash')?.amount
    try { onDone(await till.finish(merged, cash ? rounding : 0, cash && inCash !== undefined ? inCash + change : undefined)) } catch (e) { setError(messageOf(e)) }
  }
  return (
    <Modal title="Payment" width={780} onClose={onClose}>
      <form className="pay-grid" onSubmit={(e) => { e.preventDefault(); void pay() }}>
        <div className="stack">
          <div className="row between"><span className="muted">To pay</span><span className="num" style={{ fontSize: '2.35rem', fontWeight: 700, letterSpacing: '-.025em', lineHeight: 1.1 }}>{rs(cash ? due : left)}</span></div>
          {others.map((p, i) => <div key={i} className="row between"><span>{p.card ? cardName[p.card] : methodName[p.method]}{p.reference && <span className="muted small"> {p.reference}</span>}</span><span className="row"><span className="num strong">{rs(p.amount)}</span><Btn look="quiet" size="small" square aria-label={`Remove this ${methodName[p.method]} payment`} icon={<Trash2 size={16} />} onClick={() => setOthers(others.filter((_, n) => n !== i))} /></span></div>)}
          <div className="methods">{methods.map((m) => <Btn key={m} icon={icons[m]} aria-pressed={m === method} onClick={() => { setMethod(m); setText('') }}>{methodName[m]}</Btn>)}</div>
          {cash && notes.length > 0 && <div className="row wrap">{notes.map((n, i) => <Btn key={n} onClick={() => setText(String(n / 100))}>{i === 0 ? 'Exact' : money(n)}</Btn>)}</div>}
          {method === 'card' && <div className="field"><span>Kind of card (optional)</span><Seg label="Kind of card" value={card} onChange={(v) => setCard(v === card ? '' : v)} options={Object.entries(cardName)} /></div>}
          {(method === 'card' || method === 'wallet' || method === 'cheque') && <Field label={method === 'cheque' ? 'Cheque number (optional)' : 'Last 4 digits or slip number (optional)'}><input value={ref} maxLength={40} autoComplete="off" onChange={(e) => setRef(e.target.value)} /></Field>}
          {method === 'account' && info && <p className="muted">{cart.customer?.name} can still buy {rs(limit)} on credit.</p>}
          {method === 'points' && info && <p className="muted">{cart.customer?.name} has {info.points} points, worth {rs(info.pointsValue)}.</p>}
          {blocked && <Notice kind="warn">Credit and points need a connection, so the balance can be checked.</Notice>}
          {tooMuch && !blocked && <Notice kind="warn">{amount > left ? `Only ${rs(left)} is left to pay.` : `That is more than the ${rs(limit)} available.`}</Notice>}
          {cash && rounding !== 0 && <p className="small muted">Rounded by {rs(rounding)} to whole coins.</p>}
        </div>
        <div className="stack">
          <input className="display" aria-label={cash ? 'Cash received' : 'Amount'} inputMode="decimal" autoFocus data-first autoComplete="off" placeholder={money(cash ? due : Math.max(0, Math.min(left, limit)))} value={text} onChange={(e) => setText(e.target.value)} />
          <Keypad onKey={(k) => setText((t) => typeKey(t, k))} />
          <div className="row between" style={{ minHeight: 30 }}>{change > 0 && <><span className="muted">Change to give</span><span className="num strong" style={{ fontSize: '1.4rem' }}>{rs(change)}</span></>}</div>
          <Btn look="pay" size="big" block type="submit" disabled={bad}>{finishes ? 'Complete sale' : `Take ${rs(Math.max(0, amount))} and continue`}</Btn>
          {error && <Notice kind="bad">{error}</Notice>}
        </div>
      </form>
    </Modal>
  )
}

export function DoneDialog({ sale, onPrint, onClose }: { sale: Sold; onPrint: () => void; onClose: () => void }) {
  const { online } = useTill()
  return (
    <Modal title="Sale complete" width={420} onClose={onClose} footer={<><Btn icon={<Printer size={18} />} onClick={onPrint}>Print receipt</Btn><Btn look="primary" autoFocus data-first onClick={onClose}>New sale</Btn></>}>
      <div className="stack" style={{ alignItems: 'center', textAlign: 'center', padding: '6px 0 10px' }}>
        <div className="done-mark"><CheckIcon size={42} strokeWidth={3} /></div>
        {sale.change ? <div><div className="muted">Change to give</div><div className="num" style={{ fontSize: '2.7rem', fontWeight: 700, lineHeight: 1.15 }}>{rs(sale.change)}</div></div>
          : <div className="num" style={{ fontSize: '2.2rem', fontWeight: 700 }}>{rs(sale.total + sale.rounding)}</div>}
        <div className="muted">{sale.receiptNo}{!online && <><br />Saved on this till. It will be sent when the connection is back.</>}</div>
      </div>
    </Modal>
  )
}

// ---------- held sales ----------

export function HeldDialog({ onClose }: { onClose: () => void }) {
  const { held, cart, catalog } = useTill()
  const run = useTry()
  return (
    <Modal title="Recall a saved sale" width={520} onClose={onClose}>
      {cart.lines.length > 0 && held.length > 0 && <Notice>Finish or save the sale on the screen before bringing one back.</Notice>}
      {held.length === 0 ? <Empty>No sales are saved.</Empty> : <div className="stack" style={{ marginTop: 10 }}>{held.map((h, i) => (
        <div key={h.heldAt} className="row between"><div className="grow"><div className="strong clip">{h.note || h.customer?.name || `Sale saved at ${time(h.heldAt!, catalog?.store.timeZone)}`}</div><div className="muted small">{h.lines.length} lines, {rs(till.priced(h).total)}</div></div>
          <Btn look="quiet" size="small" square aria-label="Delete this saved sale" icon={<Trash2 size={17} />} onClick={() => till.dropHeld(i)} />
          <Btn look="primary" disabled={cart.lines.length > 0} onClick={async () => { if (await run(() => till.recall(i))) onClose() }}>Bring back</Btn></div>))}</div>}
    </Modal>
  )
}
export function HoldDialog({ onClose }: { onClose: () => void }) {
  const [note, setNote] = useState('')
  return <FormModal title="Save this sale for later" action="Save" width={400} onClose={onClose} save={async () => till.hold(note.trim())}><Field label="A name to find it by (optional)" help="Bring it back with Special, Recall."><input autoFocus data-first maxLength={60} value={note} onChange={(e) => setNote(e.target.value)} /></Field></FormModal>
}

// ---------- receipts, returns and voids ----------

export function ReceiptsDialog({ forReturn, first = '', onClose, onPrint }: { forReturn?: boolean; first?: string; onClose: () => void; onPrint: (s: Sold) => void }) {
  const st = useTill()
  const [q, setQ] = useState(first)
  const [list, setList] = useState<Sold[] | null>(null)
  const [open, setOpen] = useState<Sold | null>(null)
  const [mode, setMode] = useState<'view' | 'return' | 'void'>('view')
  const [note, setNote] = useState('')
  const server = st.online && !st.user?.offline
  const look = (s: Sold) => { setOpen(s); setMode(forReturn && server && s.kind === 'sale' && !s.voided && s.lines.some((l) => l.qty > (l.returned ?? 0)) ? 'return' : 'view') }
  // A whole receipt number, as the barcode on a receipt gives it, opens that receipt at once.
  const found = (rows: Sold[]) => { setList(rows); const one = isReceiptNo(q) && rows.find((s) => s.receiptNo === cleanCode(q)); if (one) { setQ(''); look(one) } }
  const load = async () => {
    const local = await till.recent()
    if (server) {
      try { await till.flush(); found(await api<Sold[]>('/till/sales' + query({ q: q.trim() }))); setNote(''); return } catch (e) { setNote(messageOf(e)) }
    } else setNote('No connection. Showing sales made on this till; returns and voids need the server.')
    found(local.filter((s) => !q.trim() || s.receiptNo.includes(q.trim().toUpperCase())).slice(0, 30))
  }
  useEffect(() => { const t = setTimeout(() => void load(), q ? 250 : 0); return () => clearTimeout(t) }, [q, server]) // eslint-disable-line
  const zone = st.catalog?.store.timeZone
  if (open && mode === 'return') return <ReturnDialog sale={open} onClose={() => setMode('view')} onDone={(s) => { onPrint(s); onClose() }} />
  if (open && mode === 'void') return <VoidDialog sale={open} onClose={() => setMode('view')} onDone={() => { setMode('view'); setOpen(null); void load() }} />
  if (open) {
    const canReturn = server && open.kind === 'sale' && !open.voided && open.lines.some((l) => l.qty > (l.returned ?? 0))
    const canVoid = canReturn && open.tillId === st.till?.id && open.shiftId === st.shift?.id && open.lines.every((l) => !l.returned)
    return (
      <Modal title={open.receiptNo} width={520} onClose={onClose} footer={<><Btn look="quiet" icon={<ArrowLeft size={18} />} onClick={() => setOpen(null)}>Back</Btn><span className="grow" />{canVoid && <Btn onClick={() => setMode('void')}>Void</Btn>}{canReturn && <Btn icon={<RotateCcw size={17} />} onClick={() => setMode('return')}>Return items</Btn>}<Btn look="primary" icon={<Printer size={17} />} onClick={() => onPrint(open)}>Print</Btn></>}>
        <div className="stack">
          <div className="row wrap"><span className="muted">{dateTime(open.soldAt, zone)}, {open.cashier}{open.customer && `, ${open.customer}`}</span>{open.voided && <Tag kind="bad">Void</Tag>}{open.kind === 'return' && <Tag kind="warn">Return</Tag>}</div>
          {open.lines.map((l) => <div key={l.id} className="row between"><span className="grow">{l.description}<br /><span className="muted small num">{showQty(l.qty)} × {money(l.unitPrice)}{l.discount !== 0 && `, ${l.discountName || 'discount'} −${money(Math.abs(l.discount))}`}{!!l.returned && `, ${showQty(l.returned)} returned`}</span></span><span className="num strong">{money(l.total)}</span></div>)}
          <div className="row between strong" style={{ borderTop: '1px solid var(--line)', paddingTop: 10 }}><span>Total</span><span className="num">{rs(open.total + open.rounding)}</span></div>
          <div className="muted small">{open.payments.map((p) => `${p.card ? cardName[p.card] : methodName[p.method]} ${money(p.amount)}`).join(', ')}</div>
        </div>
      </Modal>
    )
  }
  return (
    <Modal title={forReturn ? 'Return' : 'Receipts'} width={560} onClose={onClose}>
      <div className="stack">
        {forReturn && <p className="muted">Find the receipt of the items that came back.</p>}
        <SearchBox autoFocus data-first value={q} onChange={setQ} placeholder="Scan or type a receipt number, or a customer's phone" />
        {note && <Notice kind="warn">{note}</Notice>}
        {!list ? <div className="loading" /> : list.length === 0 ? <Empty>No receipt matches.</Empty> : <div className="stack tight">{list.map((s) => (
          <button key={s.id} type="button" className="btn quiet block" style={{ justifyContent: 'space-between', color: 'var(--ink)', minHeight: 50 }} onClick={() => look(s)}>
            <span style={{ textAlign: 'left' }}>{s.receiptNo}<br /><span className="muted small">{dateTime(s.soldAt, zone)}{s.customer && `, ${s.customer}`}</span></span>
            <span className="row">{s.voided && <Tag kind="bad">Void</Tag>}{s.kind === 'return' && <Tag kind="warn">Return</Tag>}<span className="num strong">{rs(s.total + s.rounding)}</span></span>
          </button>))}</div>}
      </div>
    </Modal>
  )
}

function VoidDialog({ sale, onClose, onDone }: { sale: Sold; onClose: () => void; onDone: () => void }) {
  const [reason, setReason] = useState('')
  const ap = useApproval()
  const run = useTry()
  const go = () => ap.need('void', async (approvals) => { if (await run(() => api(`/till/sales/${sale.id}/void`, { body: { reason, approvals } }), 'Sale voided')) { void till.refresh(); onDone() } }, `Void ${sale.receiptNo} for ${rs(sale.total + sale.rounding)}`)
  return (
    <Modal title={`Void ${sale.receiptNo}`} width={440} onClose={onClose} footer={<><Btn onClick={onClose}>Back</Btn><Btn look="danger" disabled={!reason.trim()} onClick={go}>Void sale</Btn></>}>
      <div className="stack"><p>This cancels the whole sale of {rs(sale.total + sale.rounding)} and puts the items back in stock. Give the customer their money back. The sale stays on record, marked void.</p>
        <Field label="Reason"><input autoFocus data-first value={reason} maxLength={200} onChange={(e) => setReason(e.target.value)} /></Field></div>
      {ap.dialog}
    </Modal>
  )
}

function ReturnDialog({ sale, onClose, onDone }: { sale: Sold; onClose: () => void; onDone: (s: Sold) => void }) {
  const st = useTill()
  const [qtys, setQtys] = useState<Record<string, number | null>>({})
  const [restock, setRestock] = useState(true)
  const [reason, setReason] = useState('')
  const paid = sale.payments.map((p) => p.method)
  // Money goes back the way it came unless the cashier chooses otherwise.
  const [method, setMethod] = useState(paid.length === 1 && (paid[0] === 'card' || paid[0] === 'wallet') ? paid[0] : 'cash')
  const [preview, setPreview] = useState<{ total: number; payments: Payment[] } | null>(null)
  const [error, setError] = useState('')
  const [id] = useState(() => crypto.randomUUID())
  const [receiptNo, setReceiptNo] = useState('')
  const ap = useApproval()
  const lines = sale.lines.filter((l) => (qtys[l.id] ?? 0) > 0).map((l) => ({ lineId: l.id, qty: qtys[l.id]!, restock,
    // An EPC nobody read at the sale was only a guess. Claiming those very pieces came back would be another one, so the server picks them.
    epcs: (l.epcs ?? '').split(',').filter((e) => e && !l.guessed?.includes(e)).slice(0, Math.floor(qtys[l.id]! / 1000)) }))
  const body = (p: boolean, no: string, approvals: Approval[]) => ({ id, shiftId: st.shift?.id ?? crypto.randomUUID(), saleId: sale.id, receiptNo: no, method, reason: reason || '-', lines, approvals, preview: p })
  const key = JSON.stringify([lines, method])
  useEffect(() => {
    setError('')
    if (lines.length === 0) { setPreview(null); return }
    let live = true
    const t = setTimeout(() => api<typeof preview>('/till/returns', { body: body(true, 'preview', []) }).then((p) => live && setPreview(p)).catch((e) => { if (live) { setPreview(null); setError(messageOf(e)) } }), 200)
    return () => { live = false; clearTimeout(t) }
  }, [key]) // eslint-disable-line
  const go = () => ap.need('return', async (approvals) => {
    setError('')
    try {
      const no = receiptNo || (await till.takeReceiptNo())
      setReceiptNo(no)
      const r = await api<{ id: string; receiptNo: string }>('/till/returns', { body: body(false, no, approvals) })
      till.putAside(lines.flatMap((l) => l.epcs))
      void till.refresh()
      const done = (await api<Sold[]>('/till/sales' + query({ q: r.receiptNo })))[0]
      onDone(done)
    } catch (e) { setError(messageOf(e)) }
  }, `Return on ${sale.receiptNo}${preview ? ` for ${rs(preview.total)}` : ''}`)
  return (
    <Modal title={`Return from ${sale.receiptNo}`} width={600} onClose={onClose} footer={<><Btn onClick={onClose}>Back</Btn><Btn look="primary" disabled={!preview || !reason.trim() || !st.shift} onClick={go}>{preview ? `Refund ${rs(preview.payments.reduce((a, p) => a + p.amount, 0))}` : 'Refund'}</Btn></>}>
      <div className="stack">
        {!st.shift && <Notice kind="warn">Open a shift before taking a return.</Notice>}
        {sale.lines.map((l) => { const left = l.qty - (l.returned ?? 0); return (
          <div key={l.id} className="row between"><div className="grow"><div className="clip">{l.description}</div><div className="muted small num">{left > 0 ? `${showQty(left)} can be returned` : 'Already returned'}, {money(l.unitPrice)} each</div></div>
            <div style={{ width: 92 }}><QtyBox aria-label={`How many ${l.description} to return`} placeholder="0" disabled={left <= 0} value={qtys[l.id] ?? null} onChange={(v) => setQtys({ ...qtys, [l.id]: v })} /></div>
            <Btn size="small" disabled={left <= 0} onClick={() => setQtys({ ...qtys, [l.id]: left })}>All</Btn></div>) })}
        <Check checked={restock} onChange={setRestock}>Put back in stock. Untick if it is damaged.</Check>
        <div className="grid2">
          <Field label="Reason"><input value={reason} maxLength={200} onChange={(e) => setReason(e.target.value)} /></Field>
          <div className="field"><span>Give money back by</span><Seg label="Refund method" value={method} onChange={setMethod} options={[['cash', 'Cash'], ...(['card', 'wallet'].filter((m) => paid.includes(m)).map((m) => [m, methodName[m]] as [string, string]))]} /></div>
        </div>
        {preview && <Notice>{preview.payments.map((p) => `${methodName[p.method]} ${rs(p.amount)}`).join(', ')}. This is what the customer paid for these items, after discounts.</Notice>}
        {error && <Notice kind="bad">{error}</Notice>}
      </div>
      {ap.dialog}
    </Modal>
  )
}

// ---------- drawer ----------

export function DrawerDialog({ onClose }: { onClose: () => void }) {
  const [way, setWay] = useState<'out' | 'in'>('out')
  const [amount, setAmount] = useState<number | null>(null)
  const [reason, setReason] = useState('')
  const ap = useApproval()
  const run = useTry()
  const go = () => ap.need('drawer', async (a) => { if (await run(() => till.moveCash(way === 'in' ? amount! : -amount!, reason.trim(), a), way === 'in' ? 'Cash added to the drawer' : 'Cash taken from the drawer')) onClose() }, `${way === 'in' ? 'Put' : 'Take'} ${rs(amount ?? 0)} ${way === 'in' ? 'into' : 'from'} the drawer`)
  return (
    <Modal title="Cash in or out" width={420} onClose={onClose} footer={<><Btn onClick={onClose}>Cancel</Btn><Btn look="primary" disabled={!amount || amount <= 0 || !reason.trim()} onClick={go}>Save</Btn></>}>
      <div className="stack"><Seg label="Direction" value={way} onChange={setWay} options={[['out', 'Take out'], ['in', 'Put in']]} />
        <Field label="Amount"><MoneyBox autoFocus data-first value={amount} onChange={setAmount} /></Field><Field label="Reason"><input value={reason} maxLength={200} onChange={(e) => setReason(e.target.value)} /></Field></div>
      {ap.dialog}
    </Modal>
  )
}

const NOTES = [5000, 1000, 500, 100, 75, 50, 20, 10]

/** Asked only when something stays behind: an open shift, or a sale that is not finished. */
export function LogOutDialog({ onClose, onCloseShift, onHold }: { onClose: () => void; onCloseShift: () => void; onHold: () => void }) {
  const { cart, shift } = useTill()
  const n = cart.lines.length
  return (
    <Modal title="Log out?" width={480} onClose={onClose} footer={<><Btn onClick={onClose}>Stay</Btn><Btn look="primary" data-first icon={<LogOut size={17} />} onClick={() => till.lock()}>Log out</Btn></>}>
      <div className="stack">
        {n > 0 && <div className="row between"><span><b>A sale is not finished.</b><br /><span className="muted small">{n === 1 ? 'Its item stays' : `Its ${n} lines stay`} on this till for the next person.</span></span><Btn size="small" onClick={onHold}>Save it</Btn></div>}
        {shift && <div className="row between"><span><b>The shift is still open.</b><br /><span className="muted small">Going on a break? Leave it open. Finished for the day? Count the drawer first.</span></span><Btn size="small" onClick={onCloseShift}>Close shift</Btn></div>}
      </div>
    </Modal>
  )
}

export function CloseShiftDialog({ onClose }: { onClose: () => void }) {
  const st = useTill()
  const [counts, setCounts] = useState<Record<number, number>>({})
  const [coins, setCoins] = useState<number | null>(0)
  const [note, setNote] = useState('')
  const [closed, setClosed] = useState<string | null>(null)
  const [result, setResult] = useState<{ expected: number; countedCash: number; sales: number; payments: { method: string; amount: number }[] } | null>(null)
  const [late, setLate] = useState(false)
  const total = NOTES.reduce((s, n) => s + n * 100 * (counts[n] || 0), 0) + (coins ?? 0)
  useEffect(() => {
    if (!closed) return
    void (async () => { try { await till.flush(); setResult(await api(`/till/shift/${closed}`)) } catch { setLate(true) } })()
  }, [closed])
  if (closed) {
    const diff = result ? result.countedCash - result.expected : 0
    return (
      <Modal title="Shift closed" width={440} onClose={onClose} footer={<Btn look="primary" onClick={onClose}>Done</Btn>}>
        {!result && !late && <div className="loading" />}
        {late && <Notice kind="warn">The count of {rs(total)} is saved on this till. The comparison with expected cash will show in reports once the connection is back.</Notice>}
        {result && <div className="stack">
          {diff === 0 ? <Notice kind="good">The drawer matches exactly.</Notice> : <Notice kind="warn">The drawer is {rs(Math.abs(diff))} {diff < 0 ? 'short' : 'over'}.</Notice>}
          <div className="row between"><span>Counted</span><span className="num strong">{rs(result.countedCash)}</span></div><div className="row between"><span>Expected</span><span className="num strong">{rs(result.expected)}</span></div>
          <hr style={{ width: '100%', border: 0, borderTop: '1px solid var(--line)' }} />
          {result.payments.map((p) => <div key={p.method} className="row between"><span>{methodName[p.method]}</span><span className="num">{rs(p.amount)}</span></div>)}
          <p className="muted small">{result.sales} sales in this shift.</p></div>}
      </Modal>
    )
  }
  return (
    <FormModalShift title="Count the drawer and close the shift" onClose={onClose} total={total} disabled={coins === null || st.cart.lines.length > 0} save={async () => setClosed(await till.closeShift(total, note.trim()))}>
      {st.cart.lines.length > 0 && <Notice kind="warn">Finish, save or void the sale on the screen first.</Notice>}
      <p className="muted">Count what is in the drawer. The expected amount is shown after you close.</p>
      <div className="grid3">{NOTES.map((n) => <Field key={n} label={`Rs ${n} notes`}><input inputMode="numeric" autoComplete="off" placeholder="0" value={counts[n] || ''} onChange={(e) => setCounts({ ...counts, [n]: Math.min(99999, Number(e.target.value.replace(/\D/g, ''))) })} /></Field>)}<Field label="Coins, total"><MoneyBox value={coins} onChange={setCoins} /></Field></div>
      <Field label="Note (optional)"><input value={note} maxLength={300} onChange={(e) => setNote(e.target.value)} /></Field>
    </FormModalShift>
  )
}
function FormModalShift({ title, total, children, onClose, save, disabled }: { title: string; total: number; children: ReactNode; onClose: () => void; save: () => Promise<unknown>; disabled: boolean }) {
  const run = useTry()
  return <Modal title={title} width={560} onClose={onClose} footer={<><span className="grow"><span className="muted">Counted </span><span className="num strong" style={{ fontSize: '1.25rem' }}>{rs(total)}</span></span><Btn onClick={onClose}>Cancel</Btn><Btn look="primary" disabled={disabled} onClick={() => run(save)}>Close shift</Btn></>}><div className="stack">{children}</div></Modal>
}

// ---------- RFID and sync ----------

/** For what the till did not add by itself: items that lay on the reader before this sale, were brought back, or were taken out of the cart. */
export function AddLyingBtn() {
  const say = useToast()
  const run = useTry()
  const [busy, setBusy] = useState(false)
  return <Btn look="primary" icon={<Nfc size={18} />} disabled={busy} onClick={async () => { setBusy(true); await run(async () => say(await till.addLying())); setBusy(false) }}>Add all items on the reader</Btn>
}

export function TagsDialog({ onClose }: { onClose: () => void }) {
  const { autoTags, readerLive, shift, reader, till: here } = useTill()
  const { out, cart } = till.tagList()
  const trouble = readerLive ? readerTrouble(reader, here!.name) : null
  return (
    <Modal title="RFID tags" width={560} onClose={onClose}>
      <div className="stack">
        <div className="row between wrap"><span role="status"><b className="num">{plural(cart.length, 'tag')}</b> in the cart{out.length > 0 && <>, <b className="num">{out.length}</b> read but not in the cart</>}</span>{readerLive && shift && !trouble && <AddLyingBtn />}</div>
        {trouble && <Notice kind="warn">{trouble}</Notice>}
        <Check checked={autoTags} onChange={(v) => till.setAutoTags(v)}>Add tagged items to the cart as soon as they are read</Check>
        {!readerLive && <Notice kind="warn">Not listening for readers: there is no connection, or you signed in without one. A handheld that types into the scan box still works.</Notice>}
        {out.length + cart.length === 0 ? <Empty>No tags read yet. Pass a tagged item over the reader.</Empty> : <div className="feed">
          {out.map((f) => <div key={f.epc}><div className="grow"><div className="clip">{f.text}</div><div className="mono muted">{f.epc}</div></div>
            {f.state === 'unknown' ? <Tag kind="warn">Unknown</Tag> : f.state === 'refused' ? <Tag kind="bad">Not added</Tag> : <Tag>Not in cart</Tag>}</div>)}
          {cart.map((c, i) => <div key={c.epc}><span className="num muted no">{i + 1}</span><div className="grow"><div className="clip">{c.text}</div><div className="mono muted">{c.epc}</div></div><Tag kind="good">In cart</Tag></div>)}</div>}
      </div>
    </Modal>
  )
}

export function SyncDialog({ onClose }: { onClose: () => void }) {
  const { online, waiting, refused } = useTill()
  return (
    <Modal title="Connection" width={520} onClose={onClose} footer={<Btn look="primary" onClick={() => till.beat()}>Try now</Btn>}>
      <div className="stack">
        {online ? <Notice kind="good">Connected to the server.</Notice> : <Notice kind="warn">No connection. Keep selling: everything is saved on this till and sent by itself later.</Notice>}
        <p>{waiting === 0 ? 'Everything has been sent.' : `${waiting} record${waiting === 1 ? ' is' : 's are'} waiting to be sent.`}</p>
        {refused.length > 0 && <><h3>Not accepted by the server</h3><p className="muted small">Tell an admin. A full copy is in the audit log, so it is safe to clear these here.</p>
          {refused.map((r) => <div key={r.n} className="row between"><div className="grow"><div className="strong">{String(r.data.receiptNo ?? { 'shift.open': 'Opening a shift', 'shift.close': 'Closing a shift', cash: 'Cash in or out', sale: 'Sale' }[r.type])}</div><div className="small muted">{r.message}</div></div><Btn size="small" onClick={() => till.dismissRefused(r.n!)}>Clear</Btn></div>)}</>}
      </div>
    </Modal>
  )
}

export function OffersDialog({ onClose }: { onClose: () => void }) {
  const { catalog } = useTill()
  const list = (catalog?.promotions ?? []).filter((p) => (!p.fromDate || p.fromDate <= till.today) && (!p.toDate || p.toDate >= till.today))
  return <Modal title="Offers today" width={460} onClose={onClose}>{list.length === 0 ? <Empty>No offers are running today.</Empty> : <div className="stack">{list.map((p) => <div key={p.id} className="row between"><div><div className="strong">{p.name}</div><div className="muted small">{p.kind === 'price' ? `Now ${rs(p.amount)} each` : p.kind === 'percent' ? percent(p.percentBp) + ' off' : p.kind === 'bxgy' ? `Buy ${p.buyQty}, get ${p.getQty} free` : p.minSpend ? `When spending ${rs(p.minSpend)}` : `${rs(p.amount)} off each`}</div></div>{p.coupon && <Tag kind="info">{p.coupon}</Tag>}</div>)}</div>}<p className="muted small" style={{ marginTop: 14 }}><ShieldCheck size={14} style={{ verticalAlign: -2 }} /> Offers are applied by themselves. Coupons need their code.</p></Modal>
}
