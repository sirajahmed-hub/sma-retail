import { useState } from 'react'
import { Download, Layers, Printer } from 'lucide-react'
import { query, useApi } from '../lib/api'
import { useLiveApi } from '../lib/live'
import { dateTime, day, matches, plural, qty } from '../lib/format'
import { useSearchParams } from '../lib/nav'
import { Btn, Empty, itemName, Modal, Notice, SearchBox, Seg, Table, Tag } from '../lib/ui'
import { useRange, useSession } from './session'
import { MadeTag } from './Pieces'
import { flagTag } from './Stock'

type Lot = { storeId: string; store: string; variantId: string; name: string; label: string; sku: string; place: string; unit: string; cameIn: string | null; expires: string | null; sold: number; left: number; do: string; text: string }
const tone: Record<string, ['bad' | 'warn' | 'info' | 'good' | '', string]> = { expired: ['bad', 'Expired'], front: ['warn', 'Bring to the front'], soon: ['warn', 'Expires soon'], first: ['good', 'Older'], behind: ['info', 'Newer'] }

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
  const rows = data?.filter((l) => matches(q, l.name, l.label, l.sku) && (show === '' || (show === 'do' ? ['expired', 'front', 'soon'].includes(l.do) : l.do === show)))
  const n = (what: string) => data?.filter((l) => l.do === what).length ?? 0
  return (
    <>
      <div className="page-head"><div><h1>Old and new stock</h1><p>First in, first out. What was sold from {day(range.from)} to {day(range.to)}, and what is left now.</p></div>
        <div className="row no-print"><Btn icon={<Printer size={17} />} disabled={!rows?.length} onClick={() => window.print()}>Print for the staff</Btn>{can('reports') && <a className="btn" href={'/api/reports/fifo' + query({ ...asked, format: 'csv' })} download><Download size={17} />CSV for Excel</a>}</div></div>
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
      <p className="small muted no-print">Press a line to see the EPC of each piece. Pieces that were read at the till or at the door are counted exactly. For pieces sold by barcode only, the oldest are taken as sold.</p>
      {open && <Pieces lot={open} onClose={() => setOpen(null)} />}
    </>
  )
}

/** The pieces of one lot that are still here, to find them with a handheld. */
function Pieces({ lot, onClose }: { lot: Lot; onClose: () => void }) {
  const { zone } = useSession()
  const { data, loading, error } = useApi<{ epc: string; serial: string; flag: number | null; lastSeenAt: string | null; made: boolean; reader: string | null }[]>('/stock/fifo/pieces' + query({ storeId: lot.storeId, variantId: lot.variantId, cameIn: lot.cameIn, expires: lot.expires }))
  return (
    <Modal title={itemName(lot)} width={720} onClose={onClose} footer={<><span className="grow muted">{lot.store}: <b>{qty(lot.left)}</b> left, <b>{qty(lot.sold)}</b> sold</span><Btn look="primary" onClick={onClose}>Close</Btn></>}>
      <div className="stack">
        <p className="muted">Came in on {day(lot.cameIn!)}{lot.expires && `, expires on ${day(lot.expires)}`}. {lot.text}</p>
        <section className="card"><Table what={['piece', 'pieces']} rows={data} loading={loading} error={error} rowKey={(p) => p.epc} empty="All of these are sold." cols={[
          { head: 'EPC', cell: (p) => <><span className="mono">{p.epc}</span>{p.serial && <div className="sub">Serial no. {p.serial}</div>}</> }, { head: 'Last seen', cell: (p) => (p.lastSeenAt ? <>{dateTime(p.lastSeenAt, zone)}{p.reader && <div className="sub">{p.reader}</div>}</> : p.made ? <MadeTag /> : '') }, { head: 'Flag', cell: (p) => flagTag(p.flag) }]} /></section>
      </div>
    </Modal>
  )
}
