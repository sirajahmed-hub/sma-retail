import { useEffect, useMemo, useRef, useState } from 'react'
import { ChevronLeft, ChevronRight, FileSpreadsheet, ImagePlus, Image as NoPhoto, Nfc, RotateCcw } from 'lucide-react'
import { api, ApiError, messageOf, Offline, useApi } from '../lib/api'
import { thumbnail } from '../lib/client'
import { addedMeanwhile, alreadyIn, calledRow, groupSizes, HEADS, inStockAlready, onHandAt, pictureFor, placeOf, readList, type Known, type ListRow } from '../lib/csv'
import { count, money, plural, qty } from '../lib/format'
import { MOST_PICTURE, pictureProblem, PICTURE_RULE, PICTURE_TIP, PICTURE_TYPES } from '../lib/picture'
import { dupeLines, takeTags, type Dupe } from '../lib/pieces'
import { Btn, Check, Modal, Notice, PAGE, Pager } from '../lib/ui'
import type { Category } from './category'
import { Thumb } from './CheckStock'
import { broughtBack, itemBody, newItem, newSize, toForm, type SavedItem } from './item'
import type { Rate } from './NewItem'
import { StoreField, useOneStore, useSession } from './session'
import { TagReader } from './Stock'
import { whoHas } from './taken'
import { saveCsv } from './window'

const COLOURS = ['#2f9e6e', '#2b8fb8', '#d9822b', '#5a7fd6', '#b0569b', '#7a6ff0', '#c24d4d', '#b08b2e', '#5f7d3b', '#9a5b3c', '#3d7f8c', '#8b5f9e', '#a9505e', '#5d6f8a']
const EXAMPLE = [
  ['TSH-BLU-M', '', 'E28011700000000000000001 E28011700000000000000002', 'Cotton T-shirt, plain', 'Clothing', 'Summer', 'Blue, M', 'pc', 900, 1500, 2, 5, '', '', 'Shelf 4', 'TSH-BLU-M.jpg'],
  ['MUG-WHT-01', '', '', 'Coffee mug, white', 'Home', '', '', 'pc', 300, 550, 10, 3, '', '', 'Shelf 7', 'MUG-WHT-01.jpg'],
]
type State = { kind: 'ok' | 'skip' | 'bad'; text: string }
/** The pieces of one line: the EPCs so far, the duplicates that were left out, and how many there are. */
type Got = { epcs: string[]; dupes: Dupe[]; stock: number }
type Place = ReturnType<typeof placeOf>
const nothing: Place = {}

/**
 * Enters a whole list of items at once, with their stock and their pictures. Every piece needs its EPC: from the list, or read from its tag here.
 * Each item goes in on its own, so one bad line spoils nothing.
 */
export function ImportItems({ onClose, onDone }: { onClose: () => void; onDone: () => void }) {
  const { can } = useSession()
  const { data: categories } = useApi<Category[]>('/categories')
  const { data: rates } = useApi<Rate[]>('/tax-rates')
  const { data: suppliers } = useApi<{ id: string; name: string; active: boolean }[]>('/suppliers')
  const [storeId, setStoreId] = useOneStore()
  const [file, setFile] = useState('')
  const [rows, setRows] = useState<ListRow[]>([])
  const [places, setPlaces] = useState<Map<number, Place>>(new Map())
  const [got, setGot] = useState<Record<number, Got>>({})
  const [photos, setPhotos] = useState<File[]>([])
  const [refused, setRefused] = useState<File[]>([]) // pictures that are too big, or no pictures
  const [error, setError] = useState('')
  const [busy, setBusy] = useState<'' | 'check' | 'add'>('')
  const [states, setStates] = useState<Record<number, State>>({})
  const [sum, setSum] = useState({ items: 0, pieces: 0, epcs: 0 })
  const [reading, setReading] = useState<number | null>(null)
  const [again, setAgain] = useState(false) // the list brings more pieces of items that have stock already
  const stop = useRef(false), depts = useRef<Category[]>([])
  // Two people may work through this list at two computers. This is what the others are reading now: the code of the item, and who it is.
  const [others, setOthers] = useState<Map<string, string>>(new Map())
  const [mine] = useState(() => crypto.randomUUID())
  const led = useRef(true) // whether this window chose the item, and not the person with the arrows
  useEffect(() => () => { stop.current = true; void api('/products/reading', { body: { window: mine, code: '' } }).catch(() => {}) }, [mine])

  const names = useMemo(() => photos.map((p) => p.name), [photos])
  const chosen = useMemo(() => new Map(rows.map((r) => [r.line, photos[names.indexOf(pictureFor(r, names) ?? '')]])), [rows, photos, names])
  const place = (r: ListRow) => places.get(r.line) ?? nothing
  // An item that is there keeps the picture it has. A deleted one that comes back takes the new one.
  const keeps = (r: ListRow) => { const k = place(r).more; return !!k?.active && !!k.photo }
  const mayStock = can('stock')
  const problem = (r: ListRow) => r.problem || place(r).problem || ''
  const hasStock = (r: ListRow) => mayStock && !r.loose && !states[r.line] && !problem(r) && inStockAlready(r, place(r).more, storeId)
  const inAlready = (r: ListRow) => (!again && hasStock(r) ? `In the inventory already, ${qty(onHandAt(place(r).more, storeId))} in stock.` : '')
  const usable = (r: ListRow) => !problem(r) && !place(r).skip && !inAlready(r) && states[r.line]?.kind !== 'ok' && states[r.line]?.kind !== 'skip'
  const pieces = (r: ListRow) => (mayStock && !r.loose ? (got[r.line]?.stock ?? r.stock) / 1000 : 0)
  const missing = (r: ListRow) => pieces(r) - (got[r.line]?.epcs.length ?? 0)
  // Sizes of one new item go in together. More stock of an item that is there goes in by itself.
  const open = rows.filter(usable)
  const setsOf = (list: ListRow[]) => [...groupSizes(list.filter((r) => !place(r).more)), ...list.filter((r) => place(r).more).map((r) => [r])].sort((a, b) => a[0].line - b[0].line)
  const sets = setsOf(open)
  // Everything with pieces to read, also what went in already, so that an item keeps its number: "3 of 30".
  const order = setsOf(rows.filter((r) => !problem(r) && !place(r).skip && states[r.line]?.kind !== 'skip' && pieces(r) > 0)).flat()
  const ready = sets.filter((s) => s.every((r) => missing(r) === 0)), readyLines = ready.reduce((n, s) => n + s.length, 0)
  const waiting = sets.flat().filter((r) => missing(r) !== 0)
  const dupes = waiting.flatMap((r) => got[r.line]?.dupes ?? [])
  const over = rows.length > 0 && !open.length && busy !== 'check'

  // Lines that need a look come first: those that cannot be used, and those whose EPCs are missing.
  const rank = (r: ListRow) => (problem(r) || states[r.line]?.kind === 'bad' ? 0 : place(r).skip || states[r.line] || inAlready(r) ? 2 : missing(r) !== 0 ? 1 : 2)
  const listed = [...rows].sort((a, b) => rank(a) - rank(b) || a.line - b.line)
  const [page, setPage] = useState(0)
  useEffect(() => setPage(0), [rows])
  const sight = listed.slice(page * PAGE, (page + 1) * PAGE), inSight = sight.map((r) => r.line).join()
  const [shown, setShown] = useState<Map<File, string>>(new Map())
  const small = useRef(shown)
  small.current = shown
  useEffect(() => {
    let here = true
    void (async () => {
      for (const line of inSight.split(',').map(Number)) {
        const f = chosen.get(line)
        if (!f || small.current.has(f)) continue
        try { const src = await thumbnail(f); if (!here) return; setShown((m) => new Map(m).set(f, src)) } catch { /* it is reported when the item is added */ }
      }
    })()
    return () => { here = false }
  }, [chosen, inSight])

  const codes = (list: ListRow[]) => [...new Set(list.flatMap((r) => [r.sku, r.barcode]).filter(Boolean))]
  const ask = async (list: string[]) => {
    const known: Known[] = []
    for (let i = 0; i < list.length; i += 5000) known.push(...await api<Known[]>('/products/known', { body: { codes: list.slice(i, i + 5000) }, timeout: 60000 }))
    return known
  }
  /** Looks at these lines again. What someone else put in meanwhile is marked as done. Returns the lines as they are now, and those that are done. */
  const look = async (list: ListRow[]) => {
    const known = await ask(codes(list)), fresh = new Map(list.map((r) => [r.line, placeOf(r, known)] as const)), gone = new Map<number, State>()
    for (const r of list) { const text = addedMeanwhile(place(r).more, fresh.get(r.line)!.more, storeId); if (text) gone.set(r.line, { kind: 'ok', text }) }
    setPlaces((m) => new Map([...m, ...[...fresh].filter(([line]) => !gone.has(line))]))
    if (gone.size) setStates((s) => ({ ...s, ...Object.fromEntries(gone) }))
    return { fresh, gone }
  }
  // The sizes of one item go in together, so whoever reads one of them has the whole item.
  const lead = new Map(sets.flatMap((s) => s.map((r) => [r.line, `${storeId} ${s[0].sku || s[0].barcode || calledRow(s[0])}`.toUpperCase().slice(0, 200)] as const)))
  const reader = (r: ListRow) => others.get(lead.get(r.line) ?? '')
  const hold = (reading !== null && lead.get(reading)) || '', shared = rows.length > 0 && !over
  const at = useRef({ others, lead, look, open })
  at.current = { others, lead, look, open }
  useEffect(() => {
    if (!shared) return
    let here = true, timer: ReturnType<typeof setTimeout> | undefined
    const tell = async () => {
      try {
        const now = new Map((await api<{ code: string; name: string }[]>('/products/reading', { body: { window: mine, code: hold } })).map((x) => [x.code, x.name]))
        if (!here) return
        const { others, lead, look, open } = at.current, left = open.filter((r) => { const c = lead.get(r.line) ?? ''; return others.has(c) && !now.has(c) })
        if (left.length) await look(left) // they have finished with these, so they may be in
        if (here && (now.size !== others.size || [...now].some(([c, n]) => others.get(c) !== n))) setOthers(now)
      } catch { /* the look before an item goes in still finds what the others did */ }
      if (here) timer = setTimeout(tell, 2500)
    }
    void tell()
    return () => { here = false; clearTimeout(timer) }
  }, [shared, hold, mine])
  // It may have gone in since the list was checked. Better to know before its pieces are read.
  useEffect(() => { const r = rows.find((x) => x.line === reading); if (r && at.current.lead.has(r.line)) void at.current.look([r]).catch(() => {}) }, [reading, rows])

  /** Reads the file, and asks the server which items and which EPCs are in the inventory already. */
  const load = async (f: File | undefined) => {
    if (!f) return
    setError(''); setStates({}); setAgain(false); setSum({ items: 0, pieces: 0, epcs: 0 }); setBusy('check')
    try {
      const list = readList(await f.text())
      if (list.length > 5000) throw new Error('That is more than 5,000 items. Split the file.')
      const good = list.filter((r) => !r.problem), known = await ask(codes(good))
      const all = good.flatMap((r) => r.epcs), taken = mayStock && all.length ? await whoHas(all) : new Map<string, string>()
      const there = new Set<number>() // deleted items that still have the very pieces of the list: they come back as they are
      const where = new Map(good.map((r) => {
        const p = placeOf(r, known), had = !!p.more && mayStock && alreadyIn(r, p.more, taken)
        if (had && !p.more!.active) there.add(r.line)
        return [r.line, !p.more || !p.more.active ? p : !mayStock ? { skip: 'In the inventory already.' } : had ? { skip: 'These pieces are in the inventory already.' } : p]
      }))
      setGot(Object.fromEntries(good.map((r) => [r.line, there.has(r.line) ? { stock: 0, epcs: [], dupes: [] } : { stock: r.stock, ...takeTags([], r.dupes, r.epcs, taken) }])))
      setPlaces(where); setRows(list); setFile(f.name)
    } catch (e) { setRows([]); setFile(''); setError(messageOf(e)) } finally { setBusy('') }
  }

  /** Puts these items into the inventory. Returns why the first one that failed did not go in. */
  const add = async (list: ListRow[][]): Promise<string> => {
    setBusy('add'); setError(''); stop.current = false
    const same = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase()
    if (!depts.current.length) depts.current = [...(categories ?? [])]
    const all = depts.current, usual = rates?.filter((r) => r.active).sort((a, b) => a.number - b.number || b.rateBp - a.rateBp)[0]
    const say = (list: ListRow[], s: State) => setStates((x) => ({ ...x, ...Object.fromEntries(list.map((r) => [r.line, s])) }))
    let failed = '', went = 0
    try {
      const { fresh, gone } = await look(list.flat())
      if (gone.size) went = gone.size
      for (const whole of list) {
        if (stop.current) return failed
        const sizes = whole.filter((r) => !gone.has(r.line))
        if (!sizes.length) continue
        const first = sizes[0], more = fresh.get(first.line)!.more, tags = (r: ListRow) => got[r.line]?.epcs ?? [], stock = (r: ListRow) => (mayStock ? got[r.line]?.stock ?? r.stock : 0)
        const n = sizes.reduce((s, r) => s + stock(r), 0)
        try {
          let given = 0, text = 'Added'
          const from = first.supplier ? suppliers?.find((s) => s.active && same(s.name, first.supplier)) : undefined
          const supplied = from ? [{ supplierId: from.id, name: from.name, code: '', cost: first.cost }] : []
          const deptOf = async (called: string) => {
            let dept = all.find((c) => same(c.name, called))
            if (!dept) {
              const colour = COLOURS.find((c) => all.every((d) => d.colour !== c)) ?? COLOURS[all.length % COLOURS.length]
              dept = { id: (await api<{ id: string }>('/categories', { body: { name: called, colour } })).id, name: called, colour, products: 0 }
              all.push(dept)
            }
            return dept.id
          }
          const rate = first.tax ? rates!.find((t) => t.active && (same(t.name, first.tax) || `${t.rateBp / 100}%` === first.tax.replace(/\s/g, ''))) : usual
          if (!rate && (!more || !more.active)) throw new Error(`There is no tax called “${first.tax}”.`)
          if (more && !more.active) {
            // It was deleted. It comes back with what the list says about it, and its pieces go in after that.
            const old = toForm(await api<SavedItem>(`/products/${more.productId}`)), picture = chosen.get(first.line)
            const back = broughtBack(old, more.id, { name: first.name, label: first.size, barcode: first.barcode, price: first.price, cost: first.cost, reorderPoint: first.reorder, bin: first.bin },
              { ...(first.dept && { categoryId: await deptOf(first.dept) }), ...(first.category && { subCategory: first.category }), ...(first.tax && { taxRateId: rate!.id }), ...(from && !old.suppliers.some((s) => s.supplierId === from.id) && { suppliers: supplied }), ...(picture && { picture: await thumbnail(picture) }) })
            await api(`/products/${more.productId}`, { method: 'PUT', body: itemBody(back, old) })
            const r = n > 0 ? await api<{ onHand: number; epcs: string[] }>('/stock/add', { body: { storeId, variantId: more.id, qty: n, reason: `From the list ${file}`.slice(0, 200), pieces: tags(first).map((epc) => ({ epc })), make: 0 }, timeout: 60000 }) : { onHand: more.onHand, epcs: [] }
            given = r.epcs.length; text = `Back in the inventory. ${qty(r.onHand)} in stock now.`
          } else if (more) {
            const r = await api<{ onHand: number; epcs: string[] }>('/stock/add', { body: { storeId, variantId: more.id, qty: n, reason: `From the list ${file}`.slice(0, 200), pieces: tags(first).map((epc) => ({ epc })), make: 0 }, timeout: 60000 })
            given = r.epcs.length; text = `Added to its stock. ${qty(r.onHand)} now.`
            // The stock is in. Whatever happens to the picture, this line must not go in again.
            const picture = more.photo ? undefined : chosen.get(first.line)
            if (picture) try {
              const old = toForm(await api<SavedItem>(`/products/${more.productId}`))
              await api(`/products/${more.productId}`, { method: 'PUT', body: itemBody({ ...old, picture: await thumbnail(picture) }, old) })
            } catch (e) { text += ` The picture was not saved. ${messageOf(e)}` }
          } else {
            const categoryId = await deptOf(first.dept || 'General')
            const picture = sizes.map((r) => chosen.get(r.line)).find(Boolean), loose = sizes.some((r) => r.loose)
            const item = { ...newItem(), name: first.name, categoryId, subCategory: first.category, taxRateId: rate!.id, unit: first.unit, soldByWeight: loose, trackRfid: !loose, picture: picture ? await thumbnail(picture) : '',
              suppliers: supplied,
              variants: sizes.map((r) => newSize({ label: r.size, sku: r.sku, barcode: r.barcode, price: r.price, cost: r.cost, reorderPoint: r.reorder, bin: r.bin, inStock: mayStock ? stock(r) : null, tags: loose || !stock(r) ? undefined : tags(r) })) }
            given = (await api<{ epcs: number }>('/products', { body: { ...itemBody(item), giveEpcs: false, stockStoreId: n > 0 ? storeId : null }, timeout: 60000 })).epcs
          }
          if (first.supplier && !from && !more?.active) text += `${text.endsWith('.') ? '' : '.'} The supplier is not on file.`
          went += sizes.length
          setSum((x) => ({ items: x.items + sizes.length, pieces: x.pieces + n, epcs: x.epcs + given }))
          say(sizes, { kind: 'ok', text })
        } catch (e) {
          if (e instanceof Offline) throw e
          const s: State = e instanceof ApiError && e.code === 'duplicate' ? { kind: 'skip', text: 'This SKU or barcode is in the inventory already.' } : { kind: 'bad', text: messageOf(e) }
          failed ||= s.text
          say(sizes, s)
        }
      }
    } catch (e) { failed ||= messageOf(e); setError(`${messageOf(e)} What was added so far is saved.`) } finally { setBusy(''); if (went) onDone() }
    return failed
  }

  const now = reading === null ? undefined : rows.find((r) => r.line === reading)
  const short = waiting.reduce((n, r) => n + Math.max(0, missing(r)), 0), bad = rows.filter(problem).length, stocked = rows.filter(hasStock).length
  // A picture belongs to the item it is named after. An item that has a picture already keeps it.
  const used = new Set(chosen.values()), unused = photos.filter((p) => !used.has(p)), pictured = open.filter((r) => chosen.get(r.line) && !keeps(r)), kept = open.filter((r) => chosen.get(r.line) && keeps(r)).length, back = open.filter((r) => place(r).more?.active === false).length
  const some = (list: string[]) => list.slice(0, 3).join(', ') + (list.length > 3 ? ` and ${count(list.length - 3)} more` : '')
  const holder = (epc: string) => rows.find((r) => usable(r) && got[r.line]?.epcs.includes(epc))
  return (
    <Modal title="IMPORT ITEMS" width={1080} fixed={busy === 'add'} onClose={onClose} footer={<>
      <Btn look="quiet" onClick={() => saveCsv('items.csv', HEADS, EXAMPLE)}>Save an example file</Btn><span className="grow" />
      <Btn disabled={busy === 'add'} onClick={onClose}>{sum.items || over ? 'Close' : 'Cancel'}</Btn>{!over && <Btn look="primary" busy={busy === 'add' && reading === null} disabled={!ready.length || !rates || !categories || !!busy || (mayStock && !storeId)} onClick={() => void add(ready)}>{readyLines ? `Add ${plural(readyLines, 'item')}` : 'Add the items'}</Btn>}</>}>
      <div className="stack">
        <div className="grid2">
          <div className="field"><span>1. The list, a CSV file from Excel</span><label className="btn" htmlFor="im-list"><FileSpreadsheet size={18} />{busy === 'check' ? 'Checking the list…' : file || 'Choose the CSV file'}</label><input id="im-list" type="file" accept=".csv,text/csv,text/plain" className="sr" disabled={!!busy} onChange={(e) => { void load(e.target.files?.[0]); e.target.value = '' }} /></div>
          <div className="field"><span>2. Their pictures, if you have them</span><label className="btn" htmlFor="im-photos"><ImagePlus size={18} />{photos.length ? plural(photos.length, 'picture') : 'Choose the pictures'}</label><input id="im-photos" type="file" accept={PICTURE_TYPES} multiple className="sr" disabled={!!busy} onChange={(e) => { const all = [...(e.target.files ?? [])]; setPhotos(all.filter((f) => !pictureProblem(f))); setRefused(all.filter(pictureProblem)); e.target.value = '' }} />
            <small>The name of the file says which item it belongs to: SAB-SHAMI-720.jpg goes to the SKU SAB-SHAMI-720. {PICTURE_RULE} each.</small></div>
        </div>
        {error && <Notice kind="bad">{error}</Notice>}
        {refused.length > 0 && <Notice kind="bad"><div className="stack tight"><div>{plural(refused.length, 'picture was', 'pictures were')} not taken.</div>{refused.slice(0, 5).map((f) => <div key={f.name}>{f.name}: {pictureProblem(f)}</div>)}{refused.length > 5 && <div>and {count(refused.length - 5)} more</div>}{refused.some((f) => f.size > MOST_PICTURE) && <div>{PICTURE_TIP}</div>}</div></Notice>}
        {photos.length > 0 && !rows.length && <Notice>Choose the list too. Then you see which item each picture goes to.</Notice>}
        {rows.length > 0 && unused.length > 0 && <Notice kind="warn">{plural(unused.length, 'picture fits', 'pictures fit')} no item on the list: {some(unused.map((p) => p.name))}. Name the file after the SKU of its item, such as {rows.find((r) => r.sku)?.sku ?? 'SAB-SHAMI-720'}.jpg.</Notice>}
        {sum.items > 0 && <Notice kind="good">{plural(sum.items, 'item')} added{sum.pieces > 0 && `, with ${qty(sum.pieces)} in stock`}{sum.epcs > 0 && ` and ${plural(sum.epcs, 'EPC')}`}.</Notice>}
        {rows.length > 0 && <>
          {(!over || stocked > 0) && <div className="row wrap">
            {mayStock && (stocked > 0 || open.some((r) => r.stock > 0)) && <StoreField label="Which store has this stock?" value={storeId} onChange={setStoreId} />}
            {photos.length > 0 && <span className="muted">{pictured.length > 0 && `${plural(pictured.length, 'item gets', 'items get')} a picture: ${some(pictured.map(calledRow))}. `}{kept > 0 && `${plural(kept, 'item has', 'items have')} a picture already and ${kept === 1 ? 'keeps' : 'keep'} it.`}</span>}</div>}
          {back > 0 && <Notice>{plural(back, 'item was', 'items were')} deleted before. {back === 1 ? 'It comes' : 'They come'} back, with what this list says.</Notice>}
          {stocked > 0 && <Notice><div className="stack tight"><div>{plural(stocked, 'item on this list has', 'items on this list have')} stock already{again ? '.' : `, so ${stocked === 1 ? 'it is' : 'they are'} left out.`}</div><Check checked={again} onChange={setAgain}>These are more pieces. Add them to that stock.</Check></div></Notice>}
          {bad > 0 && <Notice kind="warn">{plural(bad, 'line')} cannot be used and will be left out. The list below says why.</Notice>}
          {dupes.length > 0 && <Notice kind="bad"><div className="stack tight">{dupeLines(dupes).slice(0, 5).map((s) => <div key={s}>{s}</div>)}<div>These EPCs are left out. Read the tags of those pieces.</div></div></Notice>}
          {waiting.length > 0 && <div className="card pad row wrap"><Nfc size={22} aria-hidden /><span className="grow"><b>{short > 0 ? `${plural(short, 'piece has', 'pieces have')} no EPC yet.` : 'Some lines have more EPCs than pieces.'}</b><br /><span className="small muted">Put the items near the reader, one item at a time. Each item is saved in the inventory as soon as its own pieces are read. The others can wait.</span></span>
            <Btn look="primary" icon={<Nfc size={18} />} disabled={!!busy || !storeId || !rates || !categories} onClick={() => { led.current = true; setReading((waiting.find((r) => !reader(r)) ?? waiting[0]).line) }}>Read the EPCs</Btn></div>}
          <div className="table-wrap import-list"><table className="list"><thead><tr><th>Photo</th><th>SKU</th><th>Barcode</th><th>Description</th><th>Department</th><th className="n">Price</th><th className="n">Stock</th><th>EPC</th><th>Result</th></tr></thead><tbody>
            {sight.map((r) => {
              const s = states[r.line], p = place(r), photo = shown.get(chosen.get(r.line)!), why = problem(r), n = pieces(r), m = missing(r), live = usable(r), all = got[r.line]
              return <tr key={r.line} className={!why && (p.skip || inAlready(r)) ? 'off' : ''}><td>{p.more?.photo && (keeps(r) || !photo) ? <Thumb id={p.more.productId} at={p.more.photo} name={r.name} /> : photo ? <img className="thumb" src={photo} alt="" /> : <span className="thumb none" aria-hidden><NoPhoto size={15} strokeWidth={1.5} /></span>}</td><td className="mono">{r.sku || p.more?.sku || <span className="muted">made for you</span>}</td><td className="mono">{r.barcode}</td>
                <td>{r.name}{r.size && <span className="muted">, {r.size}</span>}</td><td>{r.dept || 'General'}</td><td className="n">{r.price === null ? '' : money(r.price)}</td><td className="n">{Number.isNaN(r.stock) ? '' : qty(all?.stock ?? r.stock)}</td>
                <td className="num">{why || p.skip || inAlready(r) || !mayStock ? '' : r.loose ? <span className="muted">Sold loose</span> : n > 0 && <span className={'nowrap ' + (m === 0 ? 'good-text' : 'short')}>{all?.epcs.length ?? 0} of {n}</span>}</td>
                <td className={why || s?.kind === 'bad' ? 'short' : s?.kind === 'ok' ? 'good-text' : 'muted'}>{why ? `Line ${r.line}: ${why}` : p.skip ?? (inAlready(r) ? inAlready(r) : live && reader(r) ? `${reader(r)} is reading it` : live && m !== 0 ? <span className="row">{s?.text}<Btn size="small" disabled={!!busy || !storeId} onClick={() => { led.current = false; setReading(r.line) }}>Read</Btn></span>
                  : s?.text ?? (p.more ? (p.more.active ? `Adds to the ${qty(p.more.onHand)} in stock` : `Was deleted, comes back${p.more.onHand ? ` with ${qty(p.more.onHand)} in stock` : ''}`) : 'Ready'))}</td></tr> })}</tbody></table></div><Pager page={page} total={rows.length} what={['line', 'lines']} onPage={setPage} /></>}
        {!rows.length && !error && <p className="muted">The first line names the columns: {HEADS.slice(0, 10).join(', ')} and so on. Only the description and the price are needed. In <b>EPC</b>, write the EPC of each piece with a space between them, or use one line for each piece. Leave it empty to read the tags here.</p>}
      </div>
      {now && <ReadEpcs key="read" row={now} place={place(now)} got={got[now.line]} photo={shown.get(chosen.get(now.line)!)} storeId={storeId} holder={holder} busy={busy === 'add'}
        at={order.indexOf(now)} total={order.length} go={(i) => { led.current = false; setReading(order[i].line) }} by={reader(now)} led={led.current} done={states[now.line]?.kind === 'ok' ? states[now.line].text : inAlready(now)}
        left={waiting.length + (usable(now) && missing(now) === 0 ? 1 : 0)} set={sets.find((s) => s.includes(now)) ?? [now]} missing={missing}
        put={(line, f) => setGot((g) => ({ ...g, [line]: f(g[line]) }))} add={(s) => add([s])}
        next={(skip) => { const at = order.indexOf(now), rest = [...order.slice(at + 1), ...order.slice(0, at)].filter((r) => usable(r) && missing(r) !== 0 && !reader(r)); led.current = true; setReading(rest.length ? rest[0].line : skip ? now.line : null) }} onClose={() => setReading(null)} />}
    </Modal>
  )
}

/** Reads the tags of one item after another. Each goes into the inventory as soon as all its pieces are read. */
function ReadEpcs({ row, place, got, photo, storeId, holder, busy, at, total, go: to, by, led, done, left, set, missing, put, add, next, onClose }: {
  row: ListRow; place: Place; got: Got; photo?: string; storeId: string; holder: (epc: string) => ListRow | undefined; busy: boolean; left: number; set: ListRow[]; missing: (r: ListRow) => number
  /** Which of all the items this is, the way to another one, and what became of it when it went in already. */
  at: number; total: number; go: (i: number) => void; done: string
  /** Who is reading this item at another computer, and whether this window chose the item by itself. */
  by?: string; led: boolean
  put: (line: number, f: (g: Got) => Got) => void; add: (set: ListRow[]) => Promise<string>; next: (skip: boolean) => void; onClose: () => void
}) {
  const [from, setFrom] = useState('')
  const [turn, setTurn] = useState(0)
  const [failed, setFailed] = useState('')
  useEffect(() => setFailed(''), [row.line])
  const own = useRef(holder)
  own.current = holder
  const need = got.stock / 1000, have = got.epcs.length, more = set.filter((r) => r !== row && missing(r) !== 0).length
  const tags = async (fresh: string[]) => {
    // Something else may have this tag already: an item in the inventory, or another line of the file.
    const taken = await whoHas(fresh, place.more?.id).catch(() => new Map<string, string>())
    for (const e of fresh) { const by = own.current(e); if (by && by.line !== row.line) taken.set(e, `${calledRow(by)}, line ${by.line} of this file`) }
    put(row.line, (g) => ({ ...g, ...takeTags(g.epcs, g.dupes, fresh, taken) }))
  }
  const go = async () => {
    if (more) { next(false); return }
    const why = await add(set)
    if (why) setFailed(why); else next(false)
  }
  // Someone else has this item, or has put it in already. Nothing was read here yet, so go on to one that is free.
  const move = led && !have && (!!by || !!done)
  const onward = useRef(next)
  onward.current = next
  useEffect(() => { if (move) onward.current(false) }, [move, row.line])
  // Duplicates are of the scan that is on the screen. The next scan starts without them, and so does the list when this item is left.
  const scanned = useRef(false), forget = useRef<(line: number) => void>(() => {})
  forget.current = (line) => put(line, (g) => ({ ...g, dupes: [] }))
  useEffect(() => { scanned.current = false; return () => { if (scanned.current) forget.current(row.line) } }, [row.line])
  const ahead = more ? 'Next size' : left > 1 ? 'Add it, then the next' : 'Add to the inventory'
  const again = () => { put(row.line, (g) => ({ ...g, epcs: [], dupes: [] })); setTurn((n) => n + 1); setFailed('') }
  return (
    <Modal title="READ THE EPCs" width={720} fixed={busy} onClose={onClose} corner={total > 1 && <>
      <Btn look="quiet" size="small" square aria-label="The item before" title="The item before" icon={<ChevronLeft size={20} />} disabled={busy || at <= 0} onClick={() => to(at - 1)} />
      <span className="num nowrap" role="status">{count(at + 1)} of {count(total)}</span>
      <Btn look="quiet" size="small" square aria-label="The next item" title="The next item" icon={<ChevronRight size={20} />} disabled={busy || at >= total - 1} onClick={() => to(at + 1)} /></>} footer={<>
      <Btn disabled={busy} onClick={onClose}>{done && !left ? 'Close' : 'Stop for now'}</Btn><span className="grow muted small" style={{ alignSelf: 'center' }}>{plural(left, 'item')} left</span>
      {left > 1 && !done && <Btn disabled={busy} onClick={() => next(true)}>Skip this item</Btn>}
      {done ? left > 0 && <Btn look="primary" onClick={() => next(false)}>Go to the next one to read</Btn>
        : <Btn look="primary" busy={busy} disabled={have !== need || !!by} onClick={() => void go()}>{ahead}</Btn>}</>}>
      <div className="stack">
        <div className="row"><span>{place.more?.photo && (place.more.active || !photo) ? <Thumb id={place.more.productId} at={place.more.photo} name={row.name} big /> : photo ? <img className="thumb big" src={photo} alt="" /> : <span className="thumb big none" aria-hidden><NoPhoto size={30} strokeWidth={1.5} /></span>}</span>
          <div className="grow"><div className="strong" style={{ fontSize: '1.15rem' }}>{row.name}{row.size && `, ${row.size}`}</div><div className="small muted">{[row.sku, row.barcode].filter(Boolean).join(', ')}{place.more && !done && `. ${qty(place.more.onHand)} in stock now.`}</div>
            <div className="num" role="status" style={{ fontSize: '1.9rem', fontWeight: 700 }}>{count(have)} <span className="muted" style={{ fontSize: '1.05rem', fontWeight: 500 }}>of {plural(need, 'piece')} read</span></div></div></div>
        {done ? <Notice kind="good">{done}</Notice> : <TagReader key={`${row.line}/${turn}`} storeId={storeId} onTags={(e) => void tags(e)} onFrom={setFrom} onStart={() => { scanned.current = true; forget.current(row.line) }} first={from} />}
        {!done && got.dupes.length > 0 && <Notice kind={have === need ? 'warn' : 'bad'}><div className="stack tight">{dupeLines(got.dupes).slice(0, 5).map((s) => <div key={s}>{s}</div>)}<div>They were saved with that item, and one tag is for one piece only. Take them away, and put the pieces of this item near the reader.</div></div></Notice>}
        {failed && <Notice kind="bad">{failed}</Notice>}
        {!done && by && <Notice kind="warn">{by} is reading this item at another computer. Take another one with the arrows above.</Notice>}
        {done ? null : have === need ? <Notice kind="good">{need === 1 ? 'It is read.' : `All ${count(need)} are read.`} Take {need === 1 ? 'it' : 'them'} away from the reader, then press “{ahead}”.</Notice>
          : have > need ? <Notice kind="warn"><div className="stack tight"><div>{plural(have - need, 'more tag was', 'more tags were')} read than there are pieces. Take other items away and read again.</div><div className="row wrap"><Btn size="small" icon={<RotateCcw size={15} />} onClick={again}>Read this item again</Btn><Btn size="small" onClick={() => put(row.line, (g) => ({ ...g, stock: have * 1000 }))}>{`No, ${count(have)} came`}</Btn></div></div></Notice>
          : <div className="row wrap"><span className="muted">Put the {plural(need, 'piece')} of this item near the reader, and nothing else.</span>{have > 0 && <Btn size="small" onClick={() => put(row.line, (g) => ({ ...g, stock: have * 1000 }))}>{`Only ${count(have)} came`}</Btn>}</div>}
        {have > 0 && <div className="feed" style={{ maxHeight: 190 }}>{got.epcs.slice(-200).reverse().map((e, i) => <div key={e}><span className="num muted" style={{ minWidth: 34 }}>{have - i}</span><span className="mono grow">{e}</span></div>)}</div>}
      </div>
    </Modal>
  )
}
