import { useEffect, useMemo, useRef, useState } from 'react'
import { FileSpreadsheet, ImagePlus, Image as NoPhoto } from 'lucide-react'
import { api, ApiError, messageOf, Offline, useApi } from '../lib/api'
import { smallPhoto } from '../lib/client'
import { groupSizes, HEADS, pictureFor, readList, type ListRow } from '../lib/csv'
import { count, money, plural, qty } from '../lib/format'
import { Btn, Check, Modal, Notice, PAGE, Pager } from '../lib/ui'
import type { Category } from './category'
import { itemBody, newItem, newSize } from './item'
import type { Rate } from './NewItem'
import { StoreField, useOneStore, useSession } from './session'
import { saveCsv } from './window'

const COLOURS = ['#2f9e6e', '#2b8fb8', '#d9822b', '#5a7fd6', '#b0569b', '#7a6ff0', '#c24d4d', '#b08b2e', '#5f7d3b', '#9a5b3c', '#3d7f8c', '#8b5f9e', '#a9505e', '#5d6f8a']
type State = { kind: 'ok' | 'skip' | 'bad'; text: string }

/** Enters a whole list of items at once, with their stock, their EPCs and their pictures. Each item goes in on its own, so one bad line spoils nothing. */
export function ImportItems({ onClose, onDone }: { onClose: () => void; onDone: () => void }) {
  const { can } = useSession()
  const { data: categories } = useApi<Category[]>('/categories')
  const { data: rates } = useApi<Rate[]>('/tax-rates')
  const { data: suppliers } = useApi<{ id: string; name: string; active: boolean }[]>('/suppliers')
  const [storeId, setStoreId] = useOneStore()
  const [file, setFile] = useState('')
  const [rows, setRows] = useState<ListRow[]>([])
  const [photos, setPhotos] = useState<File[]>([])
  const [epcs, setEpcs] = useState(true)
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const [states, setStates] = useState<Record<number, State>>({})
  const [done, setDone] = useState<{ items: number; pieces: number; epcs: number; left: number } | null>(null)
  const stop = useRef(false)
  useEffect(() => () => { stop.current = true }, [])

  const names = useMemo(() => photos.map((p) => p.name), [photos])
  const chosen = useMemo(() => new Map(rows.map((r) => [r.line, photos[names.indexOf(pictureFor(r, names) ?? '')]])), [rows, photos, names])
  // Lines that need a look come first: those that cannot be used, and afterwards those that did not go in.
  const listed = useMemo(() => { const bad = (r: ListRow) => !!r.problem || (!!done && states[r.line]?.kind !== 'ok'); return [...rows.filter(bad), ...rows.filter((r) => !bad(r))] }, [rows, done, done && states]) // eslint-disable-line
  const [page, setPage] = useState(0)
  useEffect(() => setPage(0), [rows, done])
  const sight = useMemo(() => listed.slice(page * PAGE, (page + 1) * PAGE), [listed, page])
  const [shown, setShown] = useState<Map<File, string>>(new Map())
  const small = useRef(shown)
  small.current = shown
  useEffect(() => {
    let here = true
    void (async () => {
      for (const r of sight) {
        const f = chosen.get(r.line)
        if (!f || small.current.has(f)) continue
        try { const src = await smallPhoto(f, 60); if (!here) return; setShown((m) => new Map(m).set(f, src)) } catch { /* it is reported when the item is added */ }
      }
    })()
    return () => { here = false }
  }, [chosen, sight])

  const open = async (f: File | undefined) => {
    if (!f) return
    setError(''); setDone(null); setStates({})
    try { const list = readList(await f.text()); if (list.length > 5000) throw new Error('That is more than 5,000 lines. Split the file.'); setRows(list); setFile(f.name) } catch (e) { setRows([]); setFile(''); setError(messageOf(e)) }
  }
  const good = rows.filter((r) => !r.problem), withPhoto = good.filter((r) => chosen.get(r.line)).length
  const unused = photos.length - new Set([...chosen.values()].filter(Boolean)).size
  const usual = rates?.filter((r) => r.active).sort((a, b) => a.number - b.number || b.rateBp - a.rateBp)[0]
  const mayStock = can('stock'), counts = mayStock && good.some((r) => r.stock > 0)

  const start = async () => {
    setBusy(true); setError(''); stop.current = false
    const same = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase()
    const depts = [...(categories ?? [])]
    const sum = { items: 0, pieces: 0, epcs: 0, left: 0 }
    const say = (list: ListRow[], s: State) => setStates((x) => ({ ...x, ...Object.fromEntries(list.map((r) => [r.line, s])) }))
    try {
      for (const sizes of groupSizes(good)) {
        if (stop.current) return
        const first = sizes[0]
        try {
          const called = first.dept || 'General'
          let dept = depts.find((c) => same(c.name, called))
          if (!dept) {
            const colour = COLOURS.find((c) => depts.every((d) => d.colour !== c)) ?? COLOURS[depts.length % COLOURS.length]
            dept = { id: (await api<{ id: string }>('/categories', { body: { name: called, colour } })).id, name: called, colour, products: 0 }
            depts.push(dept)
          }
          const rate = first.tax ? rates!.find((t) => t.active && (same(t.name, first.tax) || `${t.rateBp / 100}%` === first.tax.replace(/\s/g, ''))) : usual
          if (!rate) throw new Error(`There is no tax called “${first.tax}”.`)
          const from = first.supplier ? suppliers?.find((s) => s.active && same(s.name, first.supplier)) : undefined
          const picture = sizes.map((r) => chosen.get(r.line)).find(Boolean)
          const pieces = mayStock ? sizes.reduce((n, r) => n + r.stock, 0) : 0, whole = sizes.every((r) => r.stock % 1000 === 0)
          const item = { ...newItem(), name: first.name, categoryId: dept.id, subCategory: first.category, taxRateId: rate.id, unit: first.unit, soldByWeight: !whole, trackRfid: whole, picture: picture ? await smallPhoto(picture) : '',
            suppliers: from ? [{ supplierId: from.id, name: from.name, code: '', cost: first.cost }] : [],
            variants: sizes.map((r) => newSize({ label: r.size, sku: r.sku, barcode: r.barcode, price: r.price, cost: r.cost, reorderPoint: r.reorder, bin: r.bin, inStock: mayStock ? r.stock : null })) }
          const made = await api<{ epcs: number }>('/products', { body: { ...itemBody(item), giveEpcs: epcs && whole && pieces > 0, stockStoreId: pieces > 0 ? storeId : null }, timeout: 60000 })
          sum.items += sizes.length; sum.pieces += pieces; sum.epcs += made.epcs
          say(sizes, { kind: 'ok', text: first.supplier && !from ? 'Added. The supplier is not on file.' : 'Added' })
        } catch (e) {
          if (e instanceof Offline) throw e
          sum.left += sizes.length
          say(sizes, e instanceof ApiError && e.code === 'duplicate' ? { kind: 'skip', text: 'This SKU or barcode is in the inventory already.' } : { kind: 'bad', text: messageOf(e) })
        }
      }
      setDone(sum)
    } catch (e) { setError(`${messageOf(e)} What was added so far is saved. Start again with the same file: those lines are skipped.`) } finally { setBusy(false); if (sum.items) onDone() }
  }

  return (
    <Modal title="IMPORT ITEMS" width={1000} fixed={busy} onClose={onClose} footer={<>
      <Btn look="quiet" onClick={() => saveCsv('items.csv', HEADS, [['TSH-BLU-M', '', 'Cotton T-shirt, plain', 'Clothing', 'Summer', 'Blue, M', 'pc', 900, 1500, 20, 5, '', '', 'Shelf 4', 'TSH-BLU-M.jpg']])}>Save an example file</Btn><span className="grow" />
      <Btn disabled={busy} onClick={onClose}>{done ? 'Close' : 'Cancel'}</Btn>{!done && <Btn look="primary" busy={busy} disabled={!good.length || !rates || !categories} onClick={() => void start()}>{good.length ? `Add ${plural(good.length, 'item')}` : 'Add the items'}</Btn>}</>}>
      <div className="stack">
        <div className="grid2">
          <div className="field"><span>1. The list, a CSV file from Excel</span><label className="btn" htmlFor="im-list"><FileSpreadsheet size={18} />{file || 'Choose the CSV file'}</label><input id="im-list" type="file" accept=".csv,text/csv,text/plain" className="sr" disabled={busy} onChange={(e) => { void open(e.target.files?.[0]); e.target.value = '' }} /></div>
          <div className="field"><span>2. Their pictures, if you have them</span><label className="btn" htmlFor="im-photos"><ImagePlus size={18} />{photos.length ? plural(photos.length, 'picture') : 'Choose the pictures'}</label><input id="im-photos" type="file" accept="image/*" multiple className="sr" disabled={busy} onChange={(e) => { setPhotos([...(e.target.files ?? [])]); e.target.value = '' }} />
            <small>Each picture is named after its SKU, such as TSH-BLU-M.jpg.</small></div>
        </div>
        {error && <Notice kind="bad">{error}</Notice>}
        {done && <Notice kind={done.left ? 'warn' : 'good'}>{plural(done.items, 'item')} added{done.pieces > 0 && `, with ${qty(done.pieces)} in stock`}{done.epcs > 0 && ` and ${plural(done.epcs, 'EPC')}`}.{done.left > 0 && ` ${plural(done.left, 'line')} ${done.left === 1 ? 'was' : 'were'} not added. The list below says why.`}</Notice>}
        {rows.length > 0 && <>
          {!done && <div className="row wrap">
            {counts && <><StoreField label="Which store has this stock?" value={storeId} onChange={setStoreId} /><Check checked={epcs} onChange={setEpcs} disabled={busy}>Give each piece its own EPC (RFID)</Check></>}
            {photos.length > 0 && <span className="muted">{count(withPhoto)} of {plural(good.length, 'item')} {withPhoto === 1 ? 'has' : 'have'} a picture.{unused > 0 && ` ${plural(unused, 'picture')} ${unused === 1 ? 'fits' : 'fit'} no item.`}</span>}</div>}
          {rows.length > good.length && !done && <Notice kind="warn">{plural(rows.length - good.length, 'line')} cannot be used and will be left out.</Notice>}
          <div className="table-wrap import-list"><table className="list"><thead><tr><th>Photo</th><th>SKU</th><th>Barcode</th><th>Description</th><th>Department</th><th className="n">Price</th><th className="n">Stock</th><th>Result</th></tr></thead><tbody>
            {sight.map((r) => { const s = states[r.line], photo = shown.get(chosen.get(r.line)!); return <tr key={r.line} className={r.problem ? 'off' : ''}><td>{photo ? <img className="thumb" src={photo} alt="" /> : <span className="thumb none" aria-hidden><NoPhoto size={15} strokeWidth={1.5} /></span>}</td><td className="mono">{r.sku || <span className="muted">made for you</span>}</td><td className="mono">{r.barcode}</td>
              <td>{r.name}{r.size && <span className="muted">, {r.size}</span>}</td><td>{r.dept || 'General'}</td><td className="n">{r.price === null ? '' : money(r.price)}</td><td className="n">{Number.isNaN(r.stock) ? '' : qty(r.stock)}</td>
              <td className={r.problem || s?.kind === 'bad' ? 'short' : s?.kind === 'ok' ? 'good-text' : 'muted'}>{r.problem ? `Line ${r.line}: ${r.problem}` : s?.text}</td></tr> })}</tbody></table></div><Pager page={page} total={rows.length} what={['line', 'lines']} onPage={setPage} /></>}
        {!rows.length && !error && <p className="muted">The first line names the columns: {HEADS.slice(0, 10).join(', ')} and so on. Only the description and the price are needed. An item without a SKU is given one.</p>}
      </div>
    </Modal>
  )
}
