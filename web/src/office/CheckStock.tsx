import { useRef, useState, type CSSProperties } from 'react'
import { ScanBarcode } from 'lucide-react'
import { api, query, useApi } from '../lib/api'
import { useLiveApi } from '../lib/live'
import { cleanCode, scaleLabel } from '../lib/codes'
import { scanned } from '../lib/scanner'
import { count, plural, qty, rs } from '../lib/format'
import { itemsNear } from '../lib/pieces'
import { Btn, itemName, Modal, Notice, Table, Tag, useTry } from '../lib/ui'
import { useSession } from './session'
import { placesToRead, TagReader, type Looked, type Reader } from './Stock'

/** An item's photo, small. The address changes with the photo, so the browser keeps it until then. Without a photo: its first letter, in the colour of its department. */
export const Thumb = ({ id, at, name, colour, big }: { id: string; at: string | null; name: string; colour?: string; big?: boolean }) => at
  ? <img className={'thumb' + (big ? ' big' : '')} src={`/api/photos/${id}?v=${Date.parse(at)}`} alt="" loading="lazy" decoding="async" />
  : <span className={'thumb letter' + (big ? ' big' : '')} style={colour ? { '--c': colour } as CSSProperties : undefined} aria-hidden>{(name.match(/[\p{L}\p{N}]/u)?.[0] ?? '?').toUpperCase()}</span>

type Moved = { added: number; sold: number; takenOut: number; left: number }
type Found = {
  by: string
  item: { id: string; productId: string; name: string; label: string; sku: string; barcode: string | null; price: number; bin: string; reorderPoint: number; kind: string; unit: string; active: boolean; dept: string; supplier: string | null; deptColour: string; photo: string | null; epcs: number; epc: string | null } | null
  stores: ({ id: string; name: string } & Moved)[]
  piece: { epc: string; serial: string; status: string; store: string } | null
  like: { id: string; name: string; label: string; sku: string; barcode: string | null; kind: string; onHand: number }[]
}
const pieceIs: Record<string, string> = { 'in-stock': 'in stock', sold: 'sold', missing: 'missing', 'in-transit': 'on its way to another store', retired: 'retired' }

/**
 * "Check stock": any of an item's three codes tells how many came in, how many were sold and how many are left.
 * With an RFID reader in the store, holding a piece near it does the same as typing its EPC.
 */
export function CheckStock({ code: scan, onClose }: { /** What was scanned to open it. */ code?: string; onClose: () => void }) {
  const { store, stores, can } = useSession()
  const box = useRef<HTMLInputElement>(null)
  const [text, setText] = useState('')
  // What was typed, scanned or pressed. Null while the reader's tags decide.
  const [asked, setAsk] = useState<{ code?: string; id?: string } | null>(scan ? { code: scaleLabel(scan)?.code ?? cleanCode(scan) } : null)
  const run = useTry(), round = useRef(0), from = useRef('')
  const { data: readers } = useApi<Reader[]>(can('rfid', 'stock') ? '/rfid/readers' : null)
  const places = stores.filter((s) => (!store || s.id === store) && (readers ?? []).some((r) => r.active && r.storeId === s.id && placesToRead([r]).length))
  const [place, setPlace] = useState(''), readAt = (places.find((s) => s.id === place) ?? places[0])?.id
  const [tags, setTags] = useState<Looked[]>([])
  const near = itemsNear(tags), strange = tags.filter((t) => !t.variantId).length
  // Tags of one item: it shows by itself. Tags of several: the person says which.
  const ask = asked ?? (near.length === 1 ? (near[0].epcs.length === 1 && tags.some((t) => t.known && t.epc === near[0].epcs[0]) ? { code: near[0].epcs[0] } : { id: near[0].id }) : null)
  const again = () => { round.current++; setTags([]); setAsk(null); setText(''); setTimeout(() => box.current?.focus()) } // ready for a barcode too
  const read = (epcs: string[]) => {
    const now = round.current
    void run(async () => { const more = await api<Looked[]>('/rfid/look', { body: { epcs } }); if (now === round.current) setTags((t) => [...t, ...more]) })
  }
  const path = ask && '/inventory/check' + query({ ...ask, storeId: store })
  const { data, error, loading, reload } = useLiveApi<Found>(path)
  const look = () => {
    const code = scaleLabel(text)?.code ?? cleanCode(text)
    if (!code) return
    round.current++; setTags([]) // what the reader found before is another question
    if (ask?.code === code) reload()
    setAsk({ code })
    if (scanned()) setText(code)
    setTimeout(() => box.current?.select()) // ready for the next scan
  }
  const i = data?.item, all = (data?.stores ?? []).reduce<Moved>((s, x) => ({ added: s.added + x.added, sold: s.sold + x.sold, takenOut: s.takenOut + x.takenOut, left: s.left + x.left }), { added: 0, sold: 0, takenOut: 0, left: 0 })
  const tile = (name: string, n: number, look = '') => <div className={'count-tile ' + look}><span>{name}</span><b>{qty(n)}</b></div>
  return (
    <Modal title="CHECK STOCK" width={680} onClose={onClose} footer={<Btn look="primary" onClick={onClose}>Close</Btn>}>
      <div className="stack check-stock">
        <form className="row" onSubmit={(e) => { e.preventDefault(); look() }}>
          <div className="search grow"><ScanBarcode size={20} aria-hidden /><input ref={box} className="input" data-first="" data-scan="" autoFocus autoComplete="off" spellCheck={false} aria-label="SKU, barcode or EPC" placeholder="Scan a barcode, or type a SKU, a barcode or an EPC" value={text} onChange={(e) => setText(e.target.value)} /></div>
          <Btn look="primary" type="submit" busy={loading && !!ask} disabled={!text.trim()}>Check</Btn>
        </form>
        {readAt && <div className="stack tight read-near">
          {places.length > 1 && <label className="field"><span>Reader at</span><select value={readAt} onChange={(e) => { again(); setPlace(e.target.value) }}>{places.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}</select></label>}
          <TagReader key={readAt} storeId={readAt} onTags={read} onStart={again} onFrom={(f) => { if (from.current && f !== from.current) again(); from.current = f }} />
          {strange > 0 && <Notice kind="warn">{near.length ? `${plural(strange, 'other tag belongs', 'other tags belong')} to no item.` : strange === 1 ? <>This tag belongs to no item: <span className="mono">{tags[0].epc}</span></> : `These ${count(strange)} tags belong to no item.`}</Notice>}
          {near.length > 1 && <><p>There are {count(near.length)} items near the reader. Which one do you mean?</p>
            <div className="card picks-open">{near.map((x) => <button key={x.id} type="button" className="btn quiet block" aria-pressed={asked?.id === x.id} onClick={() => setAsk({ id: x.id })}><span className="clip">{itemName(x)} <span className="muted small mono">{x.sku}</span></span><span className="muted small num">{plural(x.epcs.length, 'tag')} read</span></button>)}</div></>}
        </div>}
        {error && <Notice kind="bad">{error}</Notice>}
        {!ask && !tags.length && <p className="muted">Every item has three codes. Its <b>SKU</b> and its <b>barcode</b> are the same for all its pieces. Each piece also has its own <b>EPC</b>. Any of them works here.{readAt && <> To use the EPC, hold the piece near the reader and press <b>Start</b>.</>}</p>}
        {ask && data && !i && (data.like.length === 0 ? <Notice kind="warn">No item has the code “{ask.code}”.</Notice> : <>
          <p>That is not a whole code. Which one do you mean?</p>
          <div className="card picks-open">{data.like.map((x) => <button key={x.id} type="button" className="btn quiet block" onClick={() => setAsk({ id: x.id })}><span className="clip">{itemName(x)} <span className="muted small mono">{x.sku}</span></span><span className="muted small num">{x.kind === 'standard' ? qty(x.onHand) + ' left' : x.kind === 'bundle' ? 'Kit' : 'Service'}</span></button>)}</div></>)}
        {i && <div className={'stack' + (loading ? ' dim' : '')}>
          <div className="row top">
            <Thumb id={i.productId} at={i.photo} name={i.name} colour={i.deptColour} big />
            <div className="grow"><h3>{itemName(i)} {!i.active && <Tag kind="bad">Deleted</Tag>}</h3><p className="price-line"><b>{rs(i.price)}</b> <span className="muted">{i.dept}{i.supplier && `, from ${i.supplier}`}{i.bin && `, kept at ${i.bin}`}</span></p>
              <dl className="codes"><div><dt>SKU</dt><dd className="mono">{i.sku}</dd></div><div><dt>Barcode</dt><dd className="mono">{i.barcode ?? <span className="muted">None. The SKU is printed as the barcode.</span>}</dd></div>
                <div><dt>EPC</dt><dd className="mono">{data.piece?.epc ?? i.epc ?? <span className="muted">None yet</span>}{!data.piece && i.epcs > 1 && <span className="muted"> and {count(i.epcs - 1)} more, one for each piece</span>}</dd></div></dl></div>
          </div>
          {data.piece && <Notice kind={data.piece.status === 'in-stock' ? 'good' : 'info'}>This one piece is {pieceIs[data.piece.status] ?? data.piece.status}{data.piece.store && data.piece.status !== 'in-transit' ? `, ${data.piece.store}` : ''}.{data.piece.serial && ` Serial number ${data.piece.serial}.`}</Notice>}
          {i.kind !== 'standard' ? <Notice>{i.kind === 'bundle' ? 'A kit has no stock of its own. Check the items inside it.' : 'A service has no stock to count.'}</Notice> : <>
            <div className="count-tiles" role="status">{tile('Added', all.added)}{tile('Sold', all.sold)}{all.takenOut !== 0 && tile('Taken out', all.takenOut)}{tile('Left', all.left, all.left <= 0 ? 'out' : all.left <= i.reorderPoint ? 'low' : 'left')}</div>
            {all.left <= 0 ? <p className="short">It is out of stock.</p> : all.left <= i.reorderPoint && <p className="short">It is time to order more: the reorder point is {qty(i.reorderPoint)}.</p>}
            {all.takenOut !== 0 && <p className="muted small">“Taken out” is damage, counts, and what was sent to another store.</p>}
            {data.stores.length > 1 && <div className="card"><Table rows={data.stores} rowKey={(s) => s.id} empty="" cols={[{ head: 'Store', cell: (s) => s.name }, { head: 'Added', n: true, cell: (s) => qty(s.added) }, { head: 'Sold', n: true, cell: (s) => qty(s.sold) }, { head: 'Taken out', n: true, cell: (s) => qty(s.takenOut) }, { head: 'Left', n: true, cell: (s) => <b>{qty(s.left)}</b> }]} /></div>}</>}
        </div>}
      </div>
    </Modal>
  )
}
