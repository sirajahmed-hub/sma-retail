import { useState } from 'react'
import { useSearchParams } from '../lib/nav'
import { Download, Flag, Printer, WifiOff } from 'lucide-react'
import { api, query, useApi } from '../lib/api'
import { useLiveApi } from '../lib/live'
import { count, dateTime, flagShort, flagText, methodName, money, percent, plural, qty, rs } from '../lib/format'
import { Btn, Field, FormModal, Modal, Notice, PAGE, Pager, SearchBox, Table, Tag, useToast } from '../lib/ui'
import { useReceipt } from './receipt'
import { useRange, useSession } from './session'

type Row = { id: string; receiptNo: string; kind: string; soldAt: string; total: number; rounding: number; voided: boolean; flags: string; reviewed: boolean; madeOffline: boolean; items: number; methods: string[]; store: string; cashier: string }
type Detail = {
  id: string; receiptNo: string; kind: string; soldAt: string; receivedAt: string; gross: number; discount: number; tax: number; total: number; rounding: number; cost: number | null; coupon: string | null; voided: boolean; voidedAt: string | null; reason: string
  madeOffline: boolean; reviewedAt: string | null; flags: string[]; cashier: string; voidedBy: string | null; reviewedBy: string | null; store: string; till: string; customer: { id: string; name: string; phone: string } | null
  original: { id: string; receiptNo: string } | null; returns: { id: string; receiptNo: string; total: number }[]
  lines: { id: string; description: string; qty: number; unitPrice: number; discount: number; discountName: string; taxBp: number; tax: number; total: number; returned: number; epcs: string; serials: string | null }[]; payments: { method: string; amount: number; reference: string }[]
}

export default function Sales() {
  const { store, stores, zone, can } = useSession()
  const [params, setParams] = useSearchParams()
  const show = params.get('show') ?? ''
  // Sales to review are told once, on coming to this page. Who already asked for that list needs no telling.
  const [told, setTold] = useState(() => show === 'flagged' || !can('review'))
  const [range, picker] = useRange('week')
  const [q, setQ] = useState('')
  const [page, setPage] = useState(0)
  const [open, setOpen] = useState<string | null>(null)
  const receipt = useReceipt()
  const { data, loading, error, reload } = useLiveApi<{ total: number; sum: number; rows: Row[] }>('/sales' + query({ ...(show === 'flagged' ? { from: '2020-01-01', to: range.to } : range), storeId: store, q, show, page, size: PAGE }))
  return (
    <div className="page">
      <div className="page-head"><div><h1>Sales</h1><p>{data ? `${count(data.total)} receipts, ${rs(data.sum)}` : '\u00a0'}</p></div></div>
      <div className="filters">
        {show !== 'flagged' && picker}
        <SearchBox value={q} onChange={(v) => { setQ(v); setPage(0) }} placeholder="Scan or type a receipt number" />
        <select className="input" aria-label="Which sales" value={show} onChange={(e) => { setPage(0); setParams(e.target.value ? { show: e.target.value } : {}) }}><option value="">All receipts</option><option value="flagged">To review</option><option value="returns">Returns</option><option value="voided">Voided</option><option value="offline">Made offline</option></select>
      </div>
      <section className="card">
        <Table rows={data?.rows} loading={loading} error={error} rowKey={(r) => r.id} onRow={(r) => setOpen(r.id)} off={(r) => r.voided} empty={show === 'flagged' ? 'Nothing to review.' : 'No receipts match.'} cols={[
          { head: 'Receipt', cell: (r) => <><span className="strong">{r.receiptNo}</span>{stores.length > 1 && !store && <div className="sub">{r.store}</div>}</> },
          { head: 'When', cell: (r) => dateTime(r.soldAt, zone) }, { head: 'Cashier', cell: (r) => r.cashier }, { head: 'Items', n: true, cell: (r) => r.items },
          { head: 'Paid by', cell: (r) => [...new Set(r.methods)].map((m) => methodName[m]).join(', ') },
          { head: '', cell: (r) => <span className="row wrap" style={{ gap: 5 }}>{r.voided && <Tag kind="bad">Void</Tag>}{r.kind === 'return' && <Tag kind="info">Return</Tag>}{r.flags && !r.reviewed && <Tag kind="warn" icon={<Flag />}>{r.flags.split(',').map((f) => flagShort[f] ?? f).join(', ')}</Tag>}{r.madeOffline && <Tag icon={<WifiOff />}>Offline</Tag>}</span> },
          { head: 'Total', n: true, cell: (r) => money(r.total + r.rounding) },
          { head: '', cell: (r) => <span className="row" style={{ gap: 6, justifyContent: 'flex-end' }}>
            <Btn size="small" icon={<Printer size={15} />} aria-label={'Print ' + r.receiptNo} onClick={() => receipt.print(r.id)}>Print</Btn>
            <Btn size="small" icon={<Download size={15} />} aria-label={'Download ' + r.receiptNo} onClick={() => receipt.download(r.id, r.receiptNo)}>Download</Btn></span> }]} />
        {data && <Pager page={page} total={data.total} what={['receipt', 'receipts']} onPage={setPage} />}
      </section>
      {receipt.paper}
      {open && <SaleDetail id={open} onOpen={setOpen} onClose={() => setOpen(null)} onChanged={reload} />}
      {!told && <ToReview path={'/sales' + query({ from: '2020-01-01', to: range.to, storeId: store, show: 'flagged' })} onClose={() => setTold(true)} onShow={(id) => { setTold(true); setPage(0); setQ(''); setParams({ show: 'flagged' }); if (id) setOpen(id) }} />}
    </div>
  )
}

/** The sales that someone must look at. Shows nothing while it loads, and nothing when there are none. */
function ToReview({ path, onShow, onClose }: { path: string; onShow: (id?: string) => void; onClose: () => void }) {
  const { zone } = useSession()
  const { data } = useApi<{ total: number; rows: Row[] }>(path)
  if (!data?.total) return null
  return (
    <Modal title={`${plural(data.total, 'sale')} to review`} width={640} onClose={onClose} footer={<><Btn onClick={onClose}>Later</Btn><Btn look="primary" onClick={() => onShow()}>Show these sales</Btn></>}>
      <div className="stack">
        <p className="muted">Something about {data.total === 1 ? 'this sale' : 'these sales'} was unusual. Press one to look at it, then mark it as reviewed.</p>
        <div style={{ margin: '0 -22px' }}><Table rows={data.rows.slice(0, 8)} rowKey={(x) => x.id} onRow={(x) => onShow(x.id)} empty="" cols={[
          { head: 'Receipt', cell: (x) => <><span className="strong">{x.receiptNo}</span><div className="sub">{dateTime(x.soldAt, zone)}, {x.cashier}</div></> },
          { head: 'Why', cell: (x) => x.flags.split(',').map((w) => <div key={w}>{flagText[w] ?? w}</div>) },
          { head: 'Total', n: true, cell: (x) => money(x.total + x.rounding) }]} /></div>
        {data.total > 8 && <p className="muted small">And {data.total - 8} more.</p>}
      </div>
    </Modal>
  )
}

export function SaleDetail({ id, onOpen, onClose, onChanged }: { id: string; onOpen: (id: string) => void; onClose: () => void; onChanged?: () => void }) {
  const { can, zone, me } = useSession()
  const say = useToast()
  const [review, setReview] = useState(false)
  const [note, setNote] = useState('')
  const { data: s, error, reload } = useApi<Detail>('/sales/' + id)
  const toReview = !!s && s.flags.length > 0 && !s.reviewedAt
  const receipt = useReceipt()
  return (
    <Modal title={s?.receiptNo ?? 'Receipt'} width={660} onClose={onClose} footer={s && <>
      <Btn icon={<Printer size={17} />} onClick={() => receipt.print(s.id)}>Print receipt</Btn><Btn icon={<Download size={17} />} onClick={() => receipt.download(s.id, s.receiptNo)}>Download receipt</Btn>
      {toReview && can('review') && s.cashier !== me.fullName && <Btn look="primary" onClick={() => setReview(true)}>Mark as reviewed</Btn>}</>}>
      {receipt.paper}
      {error && <Notice kind="bad">{error}</Notice>}
      {!s ? <div className="loading" /> : (
        <div className="stack">
          <div className="row wrap">{s.voided && <Tag kind="bad">Void</Tag>}{s.kind === 'return' && <Tag kind="info">Return</Tag>}{s.madeOffline && <Tag icon={<WifiOff />}>Made offline, received {dateTime(s.receivedAt, zone)}</Tag>}</div>
          <p className="muted">{dateTime(s.soldAt, zone)} at {s.store}, {s.till}. Served by {s.cashier}.{s.customer && ` Customer: ${s.customer.name}.`}{s.coupon && ` Coupon: ${s.coupon}.`}</p>
          {toReview && <Notice kind="warn"><b>To review</b><ul style={{ margin: '4px 0 0', paddingLeft: 18 }}>{s.flags.map((f) => <li key={f}>{flagText[f] ?? f}</li>)}</ul></Notice>}
          {s.reviewedAt && <Notice kind="good">Reviewed by {s.reviewedBy} on {dateTime(s.reviewedAt, zone)}. It was marked for: {s.flags.map((f) => flagShort[f] ?? f).join(', ')}.</Notice>}
          {s.voided && <Notice kind="bad">Voided by {s.voidedBy} on {dateTime(s.voidedAt!, zone)}. Reason: {s.reason}</Notice>}
          {s.original && <p>Return of <button type="button" className="btn small" onClick={() => onOpen(s.original!.id)}>{s.original.receiptNo}</button></p>}
          <div style={{ margin: '0 -22px' }}><Table all rows={s.lines} rowKey={(l) => l.id} empty="" cols={[
            { head: 'Item', cell: (l) => <>{l.description}{l.discount !== 0 && <div className="sub">{l.discountName || 'Discount'} −{money(Math.abs(l.discount))}</div>}{l.returned > 0 && <div className="sub">{qty(l.returned)} returned</div>}{l.serials && <div className="sub">Serial no. {l.serials.split(',').join(', ')}</div>}{l.epcs && <div className="sub mono" style={{ maxWidth: 330, whiteSpace: 'normal' }}>{l.epcs.split(',').join(' ')}</div>}</> },
            { head: 'Quantity', n: true, cell: (l) => qty(l.qty) }, { head: 'Price', n: true, cell: (l) => money(l.unitPrice) }, { head: 'Tax', n: true, cell: (l) => <>{money(l.tax)}<div className="sub">{percent(l.taxBp)}</div></> }, { head: 'Total', n: true, cell: (l) => money(l.total) }]} /></div>
          <div className="stack tight num">
            {s.discount !== 0 && <div className="row between"><span className="muted">Discounts</span><span>{money(s.discount)}</span></div>}
            <div className="row between"><span className="muted">Tax</span><span>{money(s.tax)}</span></div>
            {s.rounding !== 0 && <div className="row between"><span className="muted">Cash rounding</span><span>{money(s.rounding)}</span></div>}
            <div className="row between strong" style={{ fontSize: '1.15rem' }}><span>Total</span><span>{rs(s.total + s.rounding)}</span></div>
            {s.payments.map((p, i) => <div key={i} className="row between"><span className="muted">{methodName[p.method]}{p.reference && `, ${p.reference}`}</span><span>{money(p.amount)}</span></div>)}
            {s.cost !== null && <div className="row between"><span className="muted">Gross profit</span><span>{money(s.total - s.tax - s.cost)}</span></div>}
          </div>
          {s.returns.length > 0 && <div className="row wrap"><span className="muted">Returns:</span>{s.returns.map((r) => <Btn key={r.id} size="small" onClick={() => onOpen(r.id)}>{r.receiptNo}, {money(r.total)}</Btn>)}</div>}
        </div>
      )}
      {review && <FormModal title="Mark as reviewed" action="Mark as reviewed" width={420} onClose={() => setReview(false)} save={async () => { await api(`/sales/${id}/review`, { body: { note } }); say('Marked as reviewed'); reload(); onChanged?.() }}><Field label="Note (optional)"><input autoFocus data-first maxLength={200} value={note} onChange={(e) => setNote(e.target.value)} /></Field></FormModal>}
    </Modal>
  )
}
