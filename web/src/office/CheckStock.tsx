import { useRef, useState, type CSSProperties } from 'react'
import { ScanBarcode } from 'lucide-react'
import { query } from '../lib/api'
import { useLiveApi } from '../lib/live'
import { cleanCode, scaleLabel } from '../lib/codes'
import { scanned } from '../lib/scanner'
import { count, qty, rs } from '../lib/format'
import { Btn, itemName, Modal, Notice, Table, Tag } from '../lib/ui'
import { useSession } from './session'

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

/** "Check stock": any of an item's three codes tells how many came in, how many were sold and how many are left. */
export function CheckStock({ code: scan, onClose }: { /** What was scanned to open it. */ code?: string; onClose: () => void }) {
  const { store } = useSession()
  const box = useRef<HTMLInputElement>(null)
  const [text, setText] = useState('')
  const [ask, setAsk] = useState<{ code?: string; id?: string } | null>(scan ? { code: scaleLabel(scan)?.code ?? cleanCode(scan) } : null)
  const path = ask && '/inventory/check' + query({ ...ask, storeId: store })
  const { data, error, loading, reload } = useLiveApi<Found>(path)
  const look = () => {
    const code = scaleLabel(text)?.code ?? cleanCode(text)
    if (!code) return
    if (ask?.code === code) reload(); else setAsk({ code })
    if (scanned()) setText(code)
    setTimeout(() => box.current?.select()) // ready for the next scan
  }
  const i = data?.item, all = (data?.stores ?? []).reduce<Moved>((s, x) => ({ added: s.added + x.added, sold: s.sold + x.sold, takenOut: s.takenOut + x.takenOut, left: s.left + x.left }), { added: 0, sold: 0, takenOut: 0, left: 0 })
  const tile = (name: string, n: number, look = '') => <div className={'count-tile ' + look}><span>{name}</span><b>{qty(n)}</b></div>
  return (
    <Modal title="CHECK STOCK" width={680} onClose={onClose} footer={<Btn look="primary" onClick={onClose}>Close</Btn>}>
      <div className="stack check-stock">
        <form className="row" onSubmit={(e) => { e.preventDefault(); look() }}>
          <div className="search grow"><ScanBarcode size={20} aria-hidden /><input ref={box} className="input" data-first="" data-scan="" autoFocus autoComplete="off" spellCheck={false} aria-label="SKU, barcode or EPC" placeholder="Scan or type a SKU, a barcode or an EPC" value={text} onChange={(e) => setText(e.target.value)} /></div>
          <Btn look="primary" type="submit" busy={loading && !!ask} disabled={!text.trim()}>Check</Btn>
        </form>
        {error && <Notice kind="bad">{error}</Notice>}
        {!ask && <p className="muted">Every item has three codes. Its <b>SKU</b> and its <b>barcode</b> are the same for all its pieces. Each piece also has its own <b>EPC</b>. Any of them works here.</p>}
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
