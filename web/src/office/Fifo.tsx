import { useState } from 'react'
import { Download, Layers, Printer } from 'lucide-react'
import { query } from '../lib/api'
import { useLiveApi } from '../lib/live'
import { best } from '../lib/look'
import { count, dateTime, day, plural, qty } from '../lib/format'
import { useSearchParams } from '../lib/nav'
import { Btn, Empty, itemName, Modal, Notice, printPage, SearchBox, Seg, Table, Tag } from '../lib/ui'
import { useRange, useSession } from './session'
import { MadeTag } from './Pieces'
import { flagTag } from './Stock'

type Lot = { storeId: string; store: string; variantId: string; name: string; label: string; sku: string; place: string; unit: string; cameIn: string | null; expires: string | null; sold: number; left: number; do: string; text: string }
const tone: Record<string, ['bad' | 'warn' | 'info' | 'good' | '', string]> = { expired: ['bad', 'Expired'], front: ['warn', 'Bring to the front'], soon: ['warn', 'Expires soon'], first: ['good', 'In front'], behind: ['info', 'Behind'] }

/** First in, first out. A customer cannot see which piece is the older one, but its EPC tells. */
export function Fifo() {
  const { store, stores, today, can } = useSession()
  const [params, setParams] = useSearchParams()
  const show = params.get('show') ?? ''
  const [range, picker] = useRange('week')
  const [q, setQ] = useState('')
  const [open, setOpen] = useState<Lot | null>(null)
  const asked = { ...range, storeId: store }
  const { data, loading, error } = useLiveApi<Lot[]>('/stock/fifo' + query(asked))
  const rows = data && best(data, q, (l) => [l.name, l.sku], [(l) => [l.name, l.label]], (l) => [l.name, l.label, l.sku]).filter((l) => (show === '' || (show === 'do' ? ['expired', 'front', 'soon'].includes(l.do) : l.do === show)))
  const n = (what: string) => data?.filter((l) => l.do === what).length ?? 0
  return (
    <>
      <div className="page-head"><div><h1>Old and new stock</h1><p>First in, first out. What was sold from {day(range.from)} to {day(range.to)}, and what is left now.</p></div>
        <div className="row no-print"><Btn icon={<Printer size={17} />} disabled={!rows?.length} onClick={() => printPage(`Old and new stock ${today}`)}>Print for the staff</Btn>{can('reports') && <a className="btn" href={'/api/reports/fifo' + query({ ...asked, format: 'csv' })} download><Download size={17} />CSV for Excel</a>}</div></div>
      {n('front') > 0 && <Notice kind="warn">{`${plural(n('front'), 'lot')} of older stock stayed behind while newer pieces were sold. Bring the older pieces to the front of the shelf.`}</Notice>}
      <div className="filters no-print">{picker}<SearchBox value={q} onChange={setQ} placeholder="Item or SKU" />
        <Seg label="Show" value={show} onChange={(s) => setParams(s ? { show: s } : {}, { replace: true })} options={[['', 'All'], ['front', 'Bring to the front'], ['expired', 'Expired'], ['soon', 'Expires soon'], ['do', 'All three']]} /></div>
      <section className="card"><Table what={['line', 'lines']} about={q + show + query(asked)} rows={rows} loading={loading} error={error} rowKey={(l) => [l.storeId, l.variantId, l.cameIn, l.expires].join()} onRow={(l) => l.cameIn && setOpen(l)}
        empty={<Empty icon={<Layers size={34} strokeWidth={1.5} />}>{show || q ? 'Nothing to show here.' : 'No stock yet.'}</Empty>} cols={[
          { head: 'Item', cell: (l) => <><span className="strong">{itemName(l)}</span><div className="sub">{l.sku}{l.place && `, place: ${l.place}`}{stores.length > 1 && !store && `, ${l.store}`}</div></> },
          { head: 'Came in', cell: (l) => (l.cameIn ? <span style={{ whiteSpace: 'nowrap' }}>{day(l.cameIn)}</span> : <span className="muted">No EPCs</span>) },
          { head: 'Expires', cell: (l) => l.expires && <span style={{ whiteSpace: 'nowrap', color: l.expires < today ? 'var(--red-ink)' : undefined }}>{day(l.expires)}</span> },
          { head: 'Sold', n: true, cell: (l) => (l.sold ? qty(l.sold) : '') }, { head: 'Left', n: true, cell: (l) => <b>{qty(l.left)}{l.unit !== 'pc' && ` ${l.unit}`}</b> },
          { head: 'What to do', cell: (l) => l.do && <>{<Tag kind={tone[l.do][0]}>{tone[l.do][1]}</Tag>}<div className="sub wrap-text">{l.text}</div></> }]} /></section>
      <p className="small muted no-print">Press a line to see which pieces went first, which go in front now and which stay behind. Pieces that were read at the till or at the door are counted exactly. For pieces sold by barcode only, the oldest are taken as sold.</p>
      {open && <Order lot={open} range={range} onClose={() => setOpen(null)} />}
    </>
  )
}

type Here = { epc: string; serial: string; flag: number | null; cameIn: string; expires: string | null; lastSeenAt: string | null; made: boolean; reader: string | null; place: 'front' | 'behind' | 'expired' }
type Gone = { epc: string; serial: string; soldAt: string; receipt: string; cameIn: string; expires: string | null; guessed: boolean; older: number }
const places: Record<Here['place'], ['good' | 'info' | 'bad', string]> = { front: ['good', 'In front'], behind: ['info', 'Behind'], expired: ['bad', 'Take it off'] }

/** One item as a queue: what went first, what goes in front now, and what waits behind. */
function Order({ lot, range, onClose }: { lot: Lot; range: { from: string; to: string }; onClose: () => void }) {
  const { zone, today } = useSession()
  const { data, loading, error } = useLiveApi<{ left: number; sold: number; here: Here[]; gone: Gone[] }>('/stock/fifo/order' + query({ ...range, storeId: lot.storeId, variantId: lot.variantId }))
  const [show, setShow] = useState<'here' | 'gone'>('here')
  const of = (place: Here['place']) => data?.here.filter((p) => p.place === place) ?? []
  const front = of('front'), behind = of('behind'), old = of('expired'), first = data?.gone[0]
  const from = (p: Here[]) => { const days = [...new Set(p.map((x) => x.cameIn))].sort(); return days.length ? `Came in ${day(days[0])}${days.length > 1 ? ` to ${day(days[days.length - 1])}` : ''}` : '' }
  const step = (label: string, value: string, note: string) => <div><div className="label">{label}</div><div className="num strong" style={{ fontSize: '1.35rem' }}>{value}</div><div className="small muted">{note}</div></div>
  const code = (p: { epc: string; serial: string }) => <><span className="mono">{p.epc}</span>{p.serial && <div className="sub">Serial no. {p.serial}</div>}</>
  const dates = (p: { expires: string | null }) => p.expires && <span style={{ whiteSpace: 'nowrap', color: p.expires < today ? 'var(--red-ink)' : undefined }}>{day(p.expires)}</span>
  return (
    <Modal title={itemName(lot)} width={820} onClose={onClose} footer={<><span className="grow muted">{lot.store}{data && <>: <b>{count(data.left)}</b> left, <b>{count(data.sold)}</b> sold from {day(range.from)} to {day(range.to)}</>}</span><Btn look="primary" onClick={onClose}>Close</Btn></>}>
      <div className="stack">
        {data && <div className="grid3">
          {step('1. Went first', first ? dateTime(first.soldAt, zone) : 'None yet', first ? first.receipt : 'Nothing sold between these dates')}
          {step('2. Put in front now', count(front.length), from(front) || 'Nothing left to sell')}
          {step('3. Keep behind', count(behind.length), from(behind) || 'Nothing newer')}</div>}
        {old.length > 0 && <Notice kind="bad">{`${plural(old.length, 'piece')} expired. Take them off the shelf.`}</Notice>}
        {front.length > 1 && !behind.length && <p className="small muted">All of these came in together, so any of them can go next.</p>}
        <Seg label="Show" value={show} onChange={setShow} options={[['here', `Still here (${count(data?.left ?? 0)})`], ['gone', `Gone, first one first (${count(data?.sold ?? 0)})`]]} />
        <section className="card">{show === 'here'
          ? <Table key="here" what={['piece', 'pieces']} rows={data?.here} loading={loading} error={error} rowKey={(p) => p.epc} empty="All of them are sold." cols={[
            { head: 'EPC', cell: code }, { head: 'Came in', cell: (p) => <span style={{ whiteSpace: 'nowrap' }}>{day(p.cameIn)}</span> }, ...(data?.here.some((p) => p.expires) ? [{ head: 'Expires', cell: dates }] : []), { head: 'Place', cell: (p) => <Tag kind={places[p.place][0]}>{places[p.place][1]}</Tag> },
            { head: 'Last seen', cell: (p) => (p.lastSeenAt ? <>{dateTime(p.lastSeenAt, zone)}{p.reader && <div className="sub">{p.reader}</div>}</> : p.made ? <MadeTag /> : '') }, { head: 'Flag', cell: (p) => flagTag(p.flag) }]} />
          : <Table key="gone" what={['piece', 'pieces']} rows={data?.gone.map((p, i) => ({ ...p, no: i + 1 }))} loading={loading} error={error} rowKey={(p) => p.epc} empty="Nothing sold between these dates." cols={[
            { head: 'No.', n: true, cell: (p) => p.no }, { head: 'EPC', cell: code }, { head: 'Sold', cell: (p) => <><span style={{ whiteSpace: 'nowrap' }}>{dateTime(p.soldAt, zone)}</span><div className="sub">{p.receipt}</div></> }, { head: 'Came in', cell: (p) => <span style={{ whiteSpace: 'nowrap' }}>{day(p.cameIn)}</span> }, ...(data?.gone.some((p) => p.expires) ? [{ head: 'Expires', cell: dates }] : []),
            { head: '', cell: (p) => (p.guessed ? <span className="small muted wrap-text">Sold by barcode, so the oldest was taken</span> : p.older > 0 && <><Tag kind="warn">Too early</Tag><div className="sub wrap-text">{qty(p.older)} older still here</div></>) }]} />}</section>
      </div>
    </Modal>
  )
}
