import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { api, messageOf } from '../lib/api'
import { matches, money, qty as showQty } from '../lib/format'
import { Grid, gridKey, type GridCol } from '../lib/grid'
import { Btn, Modal, Notice } from '../lib/ui'
import { till, useTill, type Good } from './engine'

// The FIND ITEM window of Retail Plus: "Look For" at the top, the list under it, and a row of keys.
// "Find By" swaps the keys for the columns to search in. The list is then sorted by that column, with the column tinted.

export type Way = 'code' | 'name' | 'dept' | 'supplier' | 'epc'
export type Found = { good: Good; epc?: string; serial?: string }
type Key = { key: string; text: string; act: () => void; off?: boolean; on?: boolean }

const heads: Record<Way, string> = { code: 'Code', name: 'Description', dept: 'Department', supplier: 'Supplier', epc: 'EPC or serial number' }
/** The order of the columns, as Retail Plus has it for each way of finding. The column searched in comes with a tint. */
const order: Record<Way, string[]> = {
  code: ['code', 'name', 'size', 'dept', 'supplier'], name: ['name', 'size', 'code', 'dept', 'supplier'],
  dept: ['dept', 'code', 'name', 'size', 'supplier'], supplier: ['supplier', 'code', 'name', 'size', 'dept'], epc: ['epc', 'code', 'name', 'size', 'dept'],
}
const up = new Intl.Collator('en', { numeric: true, sensitivity: 'base' }).compare

/** Every item that fits, in the order of the column searched in. Blanks come first, as they did. */
export function findItems(goods: Good[], way: Exclude<Way, 'epc'>, text: string): Good[] {
  const t = text.trim()
  const fits = !t ? goods : goods.filter((g) => (way === 'code' ? matches(t, g.sku, g.barcode) : way === 'name' ? matches(t, g.name, g.label) : way === 'dept' ? matches(t, g.dept) : matches(t, g.supplier)))
  const by = (g: Good) => (way === 'code' ? g.sku : way === 'name' ? g.name : way === 'dept' ? g.dept : g.supplier)
  return [...fits].sort((a, b) => up(by(a), by(b)) || (way === 'name' ? up(a.label, b.label) : 0) || up(a.sku, b.sku))
}

export function FindItem({ first = '', way: start = 'name', onPick, onClose }: { first?: string; way?: Way; onPick: (f: Found) => void; onClose: () => void }) {
  const s = useTill()
  const [way, setWay] = useState<Way>(start)
  const [text, setText] = useState(first)
  const [at, setAt] = useState(0)
  const [choosing, setChoosing] = useState(false)
  const [more, setMore] = useState<'photo' | 'notes' | 'location' | 'help' | null>(null)
  const box = useRef<HTMLInputElement>(null)
  const rows = useMemo<Found[]>(() => (way !== 'epc' ? findItems(s.goods, way, text).map((good) => ({ good }))
    : till.pieces(text.trim() ? { part: text } : {}, 1000).map((p) => ({ good: p.good, epc: p.epc, serial: p.serial }))), [s.goods, s.stock, s.cart, way, text])
  const mark = Math.min(at, rows.length - 1), now = rows[mark]
  const ok = () => { if (now) onPick(now) }
  const by = (w: Way) => { setWay(w); setText(''); setAt(0); setChoosing(false); box.current?.focus() }

  const cells: Record<string, Omit<GridCol<Found>, 'key' | 'tint'>> = {
    code: { head: 'Code', w: 130, cell: (f) => <span className="mono">{f.good.sku}</span> }, name: { head: 'Description', w: 240, grow: true, cell: (f) => f.good.name }, size: { head: 'Size', w: 110, cell: (f) => f.good.label },
    dept: { head: 'Department', w: 140, cell: (f) => f.good.dept }, supplier: { head: 'Supplier', w: 160, cell: (f) => f.good.supplier }, epc: { head: 'EPC', w: 270, cell: (f) => <span className="mono">{f.serial ? `${f.serial} · ` : ''}{f.epc}</span> },
  }
  const cols: GridCol<Found>[] = [...order[way].map((k) => ({ ...cells[k], key: k, tint: k === way })),
    ...(way === 'epc' ? [] : [{ key: 'stock', head: 'In stock', w: 90, n: true, cell: (f: Found) => { const left = till.available(f.good); return f.good.service ? '' : <span className={left <= 0 ? 'short' : ''}>{showQty(left)}</span> } }]),
    { key: 'price', head: 'Price', w: 100, n: true, cell: (f) => money(f.good.price) }]

  const keys: Key[] = choosing
    ? [{ key: 'F2', text: 'Code', act: () => by('code'), on: way === 'code' }, { key: 'F3', text: 'Descrip', act: () => by('name'), on: way === 'name' }, { key: 'F4', text: 'Dept', act: () => by('dept'), on: way === 'dept' },
      { key: 'F5', text: 'Supplier', act: () => by('supplier'), on: way === 'supplier' }, { key: 'F6', text: 'EPC', act: () => by('epc'), on: way === 'epc' }, { key: 'F12', text: 'Cancel', act: () => setChoosing(false) }]
    : [{ key: 'F2', text: 'Photo', act: () => setMore('photo'), off: !now?.good.photo }, { key: 'F3', text: 'Notes', act: () => setMore('notes'), off: !now?.good.notes }, { key: 'F4', text: 'Location', act: () => setMore('location'), off: !now },
      { key: 'F5', text: 'Find By', act: () => setChoosing(true) }, { key: 'F12', text: 'Cancel', act: onClose }, { key: 'Enter', text: 'OK', act: ok, off: !now }]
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
    <Modal title="FIND ITEM" width={1060} onClose={() => (choosing ? setChoosing(false) : onClose())}>
      <form className="find-item" onSubmit={(e) => { e.preventDefault(); if (!choosing) ok() }}>
        <div className="look-for"><label htmlFor="look-for">Look For</label>
          <input id="look-for" ref={box} data-first="" className="input" autoComplete="off" spellCheck={false} placeholder={heads[way]} value={text} onChange={(e) => { setText(e.target.value); setAt(0) }}
            onKeyDown={(e) => { const to = gridKey(e.key, mark, rows.length); if (to !== null) { e.preventDefault(); setAt(to) } }} />
          <Btn onClick={() => setMore('help')}>Help</Btn></div>
        <Grid label="Items" cols={cols} count={rows.length} row={(i) => rows[i]} at={mark} onAt={setAt} onOpen={onPick} sort={way} empty={way === 'epc' && !text ? 'No pieces with an EPC are in stock.' : `Nothing matches “${text.trim()}” in ${heads[way]}.`} />
        <div className="keys-row" role="group" aria-label={choosing ? 'Find by' : 'Keys'}>{keys.map((k) => <button key={k.key + k.text} type={k.text === 'OK' ? 'submit' : 'button'} className={'fkey' + (k.text === 'OK' ? ' ok' : '')} aria-pressed={k.on} disabled={k.off} onClick={k.text === 'OK' ? undefined : k.act}><span>{k.text}</span><kbd>{k.key}</kbd></button>)}</div>
        <p className="muted small" role="status">{choosing ? 'Choose what to look in. The list is sorted by it.' : `${rows.length.toLocaleString('en')}${way === 'epc' && rows.length === 1000 ? ' or more' : ''} found, sorted by ${heads[way].toLowerCase()}`}</p>
      </form>
      {more === 'help' && <Say title="Help" onClose={() => setMore(null)}><p>Type in <b>Look For</b>. The list shows what fits. Choose a line with the arrow keys or the mouse and press <b>Enter</b>, or double-click it.</p><p style={{ marginTop: 8 }}><b>Find By</b> changes what you look in: code, description, department, supplier, or the EPC of a single piece.</p></Say>}
      {more === 'notes' && now && <Say title={now.good.name} onClose={() => setMore(null)}><p style={{ whiteSpace: 'pre-line' }}>{now.good.notes}</p></Say>}
      {more === 'location' && now && <Say title="Location" onClose={() => setMore(null)}><p><b>{now.good.name}</b></p><p>{now.good.bin ? `Place: ${now.good.bin}` : 'No place has been entered for this item.'}</p><p>{now.good.service ? '' : `In stock: ${showQty(till.available(now.good))} ${now.good.unit}`}</p></Say>}
      {more === 'photo' && now && <ItemPhoto good={now.good} onClose={() => setMore(null)} />}
    </Modal>
  )
}

export const Say = ({ title, children, onClose }: { title: string; children: ReactNode; onClose: () => void }) => <Modal title={title} width={440} onClose={onClose} footer={<Btn look="primary" data-first="" onClick={onClose}>OK</Btn>}>{children}</Modal>

export function ItemPhoto({ good, onClose }: { good: Good; onClose: () => void }) {
  const [photo, setPhoto] = useState('')
  const [error, setError] = useState('')
  useEffect(() => { api<{ data: string }>('/till/photo/' + good.productId).then((r) => setPhoto(r.data)).catch((e) => setError(messageOf(e))) }, [good])
  return <Say title={good.name} onClose={onClose}>{error ? <Notice kind="warn">{error}</Notice> : photo ? <img src={photo} alt={good.name} style={{ display: 'block', margin: 'auto', maxWidth: '100%', borderRadius: 12 }} /> : <div className="loading" />}</Say>
}
