import { useEffect, useMemo, useRef, useState, type CSSProperties, type ReactNode } from 'react'
import { api, messageOf } from '../lib/api'
import { cleanCode } from '../lib/codes'
import { count, money, qty as showQty, rs } from '../lib/format'
import { Grid, gridKey, unmarked, type GridCol } from '../lib/grid'
import { scanned } from '../lib/scanner'
import { Btn, Modal, Notice } from '../lib/ui'
import { till, useTill, type Good } from './engine'
import { lookFor } from './look'

// The FIND ITEM window of Retail Plus: "Look For" at the top, the list under it, and a row of keys.
// One box looks in everything, so nobody has to choose first what to look in. A scan here shows the item and does not sell it.

export type Found = { good: Good; epc?: string; serial?: string }
type Key = { key: string; text: string; act: () => void; off?: boolean }

export function FindItem({ first = '', onPick, onClose }: { first?: string; onPick: (f: Found) => void; onClose: () => void }) {
  const s = useTill()
  const [text, setText] = useState(first)
  const [at, setAt] = useState(unmarked()) // nothing is chosen until someone chooses, so an Enter too many sells nothing
  const [more, setMore] = useState<'photo' | 'notes' | 'location' | 'help' | null>(null)
  const [shown, setShown] = useState(false) // the item was scanned, so its details stand out
  const box = useRef<HTMLInputElement>(null)
  // Four signs are enough to look among the EPCs and serial numbers, when no item has them.
  const rows = useMemo<Found[]>(() => { const goods = lookFor(s.goods, text); return goods.length || text.trim().length < 4 ? goods.map((good) => ({ good })) : till.pieces({ part: text }, 1000).map((p) => ({ good: p.good, epc: p.epc, serial: p.serial })) }, [s.goods, s.stock, s.cart, text])
  const pieces = !!rows[0]?.epc
  // The only item that fits what was typed or scanned needs no choosing.
  const mark = Math.min(at < 0 && text.trim() && (shown || rows.length === 1) ? 0 : at, rows.length - 1), now = rows[mark] as Found | undefined
  const type = (x: string) => { setText(x); setAt(unmarked()); setShown(false) }
  const ok = () => {
    const code = scanned()
    if (code) { type(cleanCode(code)); setShown(true); setTimeout(() => box.current?.select()); return } // the next scan takes its place
    if (now) onPick(now)
  }
  const cols: GridCol<Found>[] = [
    { key: 'name', head: 'Description', w: 240, grow: true, cell: (f) => f.good.name }, { key: 'size', head: 'Size', w: 110, cell: (f) => f.good.label },
    { key: 'code', head: 'SKU', w: 130, cell: (f) => <span className="mono">{f.good.sku}</span> },
    ...(pieces ? [{ key: 'epc', head: 'EPC', w: 270, cell: (f: Found) => <span className="mono">{f.serial ? `${f.serial} · ` : ''}{f.epc}</span> }] : []),
    { key: 'dept', head: 'Department', w: 140, cell: (f) => f.good.dept }, ...(pieces ? [] : [{ key: 'supplier', head: 'Supplier', w: 160, cell: (f: Found) => f.good.supplier },
      { key: 'stock', head: 'In stock', w: 90, n: true, cell: (f: Found) => { const left = till.available(f.good); return f.good.service ? '' : <span className={left <= 0 ? 'short' : ''}>{showQty(left)}</span> } }]),
    { key: 'price', head: 'Price', w: 100, n: true, cell: (f) => money(f.good.price) }]

  const keys: Key[] = [{ key: 'F2', text: 'Photo', act: () => setMore('photo'), off: !now?.good.photo }, { key: 'F3', text: 'Notes', act: () => setMore('notes'), off: !now?.good.notes }, { key: 'F4', text: 'Location', act: () => setMore('location'), off: !now },
    { key: 'F12', text: 'Cancel', act: onClose }, { key: 'Enter', text: 'OK', act: ok, off: !now }]
  const act = useRef(keys)
  act.current = keys
  useEffect(() => {
    if (more) return
    const press = (e: KeyboardEvent) => {
      if (!/^F\d{1,2}$/.test(e.key)) return
      e.preventDefault()
      const k = e.key === 'F1' ? null : act.current.find((k) => k.key === e.key)
      if (e.key === 'F1') setMore('help')
      else if (k && !k.off && !e.repeat) k.act()
    }
    window.addEventListener('keydown', press)
    return () => window.removeEventListener('keydown', press)
  }, [more])

  return (
    <Modal title="FIND ITEM" width={1060} onClose={onClose}>
      <form className="find-item" onSubmit={(e) => { e.preventDefault(); ok() }}>
        <div className="look-for"><label htmlFor="look-for">Look For</label>
          <input id="look-for" ref={box} data-first="" data-scan="" className="input" autoComplete="off" spellCheck={false} placeholder="Type a name, SKU, department, supplier or EPC, or scan a barcode" value={text} onChange={(e) => type(e.target.value)}
            onKeyDown={(e) => {
              // Enter goes to the first line of what was typed. The next Enter takes it.
              const to = e.key === 'Enter' && !now && text.trim() && rows.length ? 0 : gridKey(e.key, mark, rows.length)
              if (to !== null) { e.preventDefault(); setAt(to) }
            }} />
          <Btn onClick={() => setMore('help')}>Help</Btn></div>
        <Grid label="Items" cols={cols} count={rows.length} row={(i) => rows[i]} at={mark} onAt={setAt} onOpen={onPick} empty={shown ? `No item has the code ${text}.` : `Nothing matches “${text.trim()}”.`} />
        {now ? <Facts found={now} on={shown} /> : <div className="item-facts none">{rows.length > 0 && 'Choose an item to see its picture, price and stock.'}</div>}
        <div className="keys-row five" role="group" aria-label="Keys">{keys.map((k) => <button key={k.key} type={k.text === 'OK' ? 'submit' : 'button'} className={'fkey' + (k.text === 'OK' ? ' ok' : '')} disabled={k.off} onClick={k.text === 'OK' ? undefined : k.act}><span>{k.text}</span><kbd>{k.key}</kbd></button>)}</div>
        <p className="muted small" role="status">{shown && now ? 'Scanned. Press Enter to add it to the sale, or scan the next one.' : `${count(rows.length)}${pieces && rows.length === 1000 ? ' or more' : ''} found`}</p>
      </form>
      {more === 'help' && <Say title="Help" onClose={() => setMore(null)}><p>Type in <b>Look For</b>: a name, a SKU, a department, a supplier or an EPC. What begins with your letters comes first. Choose a line with the arrow keys or the mouse and press <b>Enter</b>, or double-click it.</p><p style={{ marginTop: 8 }}><b>Scan a barcode</b> here to see the item: its price, its stock and its place. It is not sold until you press Enter.</p></Say>}
      {more === 'notes' && now && <Say title={now.good.name} onClose={() => setMore(null)}><p style={{ whiteSpace: 'pre-line' }}>{now.good.notes}</p></Say>}
      {more === 'location' && now && <Say title="Location" onClose={() => setMore(null)}><p><b>{now.good.name}</b></p><p>{now.good.bin ? `Place: ${now.good.bin}` : 'No place has been entered for this item.'}</p><p>{now.good.service ? '' : `In stock: ${showQty(till.available(now.good))} ${now.good.unit}`}</p></Say>}
      {more === 'photo' && now && <ItemPhoto good={now.good} onClose={() => setMore(null)} />}
    </Modal>
  )
}

/** Pictures that were asked for a moment ago. They are 5 KB at most, and the oldest go first. */
const photos = new Map<string, string>()

/** What there is to know about the marked item, under the list. */
function Facts({ found: { good: g, epc }, on }: { found: Found; on: boolean }) {
  const [photo, setPhoto] = useState(photos.get(g.productId) ?? '')
  useEffect(() => {
    const have = photos.get(g.productId) ?? ''
    setPhoto(have)
    if (have || !g.photo) return
    let here = true
    // Not for every line that the arrow keys run past.
    const t = setTimeout(() => api<{ data: string }>('/till/photo/' + g.productId).then((r) => { if (photos.size >= 200) photos.delete(photos.keys().next().value!); photos.set(g.productId, r.data); if (here) setPhoto(r.data) }).catch(() => {}), 120)
    return () => { here = false; clearTimeout(t) }
  }, [g])
  const left = till.available(g)
  const fact = (name: string, value: ReactNode) => <div><dt>{name}</dt><dd>{value}</dd></div>
  return (
    <div className={'item-facts' + (on ? ' on' : '')}>
      {photo ? <img className="thumb big" src={photo} alt="" /> : <span className="thumb letter big" style={{ '--c': g.colour } as CSSProperties} aria-hidden>{(g.name[0] ?? '?').toUpperCase()}</span>}
      <div className="grow"><h3>{g.name}{g.label && <span className="muted">, {g.label}</span>}</h3>
        <dl>{fact('SKU', <span className="mono">{g.sku}</span>)}{fact('Barcode', g.barcode ? <span className="mono">{g.barcode}</span> : 'None')}{fact('Department', g.dept)}{fact('Supplier', g.supplier || 'None')}{g.bin && fact('Place', g.bin)}{epc && fact('EPC', <span className="mono">{epc}</span>)}</dl></div>
      <div className="big-facts"><b>{rs(g.price)}</b>{!g.service && <span className={left <= 0 ? 'short' : 'muted'}>{left <= 0 ? 'Out of stock' : `${showQty(left)} in stock`}</span>}</div>
    </div>
  )
}

export const Say = ({ title, children, onClose }: { title: string; children: ReactNode; onClose: () => void }) => <Modal title={title} width={440} onClose={onClose} footer={<Btn look="primary" data-first="" onClick={onClose}>OK</Btn>}>{children}</Modal>

export function ItemPhoto({ good, onClose }: { good: Good; onClose: () => void }) {
  const [photo, setPhoto] = useState('')
  const [error, setError] = useState('')
  useEffect(() => { api<{ data: string }>('/till/photo/' + good.productId).then((r) => setPhoto(r.data)).catch((e) => setError(messageOf(e))) }, [good])
  return <Say title={good.name} onClose={onClose}>{error ? <Notice kind="warn">{error}</Notice> : photo ? <img src={photo} alt={good.name} style={{ display: 'block', margin: 'auto', maxWidth: '100%', borderRadius: 12 }} /> : <div className="loading" />}</Say>
}
