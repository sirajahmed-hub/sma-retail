import { useState } from 'react'
import { Printer } from 'lucide-react'
import { api, query } from '../lib/api'
import { Barcode } from '../lib/barcode'
import { money, plural, rs } from '../lib/format'
import { Btn, Check, Field, FormModal, IntBox, itemName, Modal, Notice, PercentBox, Seg, Table, usePrint, useToast, useTry } from '../lib/ui'
import { useSession } from './session'

export function PriceDialog({ ids, onClose, onDone }: { ids: string[]; onClose: () => void; onDone: () => void }) {
  const say = useToast()
  const [way, setWay] = useState<'up' | 'down'>('up')
  const [bp, setBp] = useState<number | null>(null)
  const [roundTo, setRoundTo] = useState(500)
  const [levels, setLevels] = useState(true)
  const [rows, setRows] = useState<{ id: string; name: string; sku: string; before: number; after: number }[] | null>(null)
  const call = (apply: boolean) => api<typeof rows>('/prices', { body: { variantIds: ids, changeBp: way === 'up' ? bp : -bp!, roundTo, apply, levels } })
  return (
    <FormModal title="Change prices" width={620} action={rows ? `Save ${plural(rows.filter((r) => r.before !== r.after).length, 'new price')}` : 'Show the new prices'} disabled={!bp} onClose={onClose}
      save={async () => { if (!rows) { setRows(await call(false)); return 'stay' } await call(true); say('Prices changed'); onDone() }}>
      <p className="muted">For {plural(ids.length, 'selected item')}.</p>
      <div className="grid3">
        <div className="field"><span>Change</span><Seg label="Direction" value={way} onChange={(w) => { setWay(w); setRows(null) }} options={[['up', 'Up'], ['down', 'Down']]} /></div>
        <Field label="By (%)"><PercentBox data-first value={bp} onChange={(b) => { setBp(b); setRows(null) }} /></Field>
        <Field label="Round to"><select value={roundTo} onChange={(e) => { setRoundTo(Number(e.target.value)); setRows(null) }}><option value={100}>Rs 1</option><option value={500}>Rs 5</option><option value={1000}>Rs 10</option><option value={5000}>Rs 50</option></select></Field>
      </div>
      <Check checked={levels} onChange={(v) => { setLevels(v); setRows(null) }}>Change price levels 2, 3 and 4 as well</Check>
      {rows && <div style={{ maxHeight: 330, overflow: 'auto', margin: '0 -22px' }}><Table all rows={rows} rowKey={(r) => r.id} empty="" cols={[{ head: 'Item', cell: (r) => <>{r.name}<div className="sub">{r.sku}</div></> }, { head: 'Now', n: true, cell: (r) => money(r.before) }, { head: 'New', n: true, cell: (r) => <b>{money(r.after)}</b> }]} /></div>}
    </FormModal>
  )
}

/** `n` is how many labels to print, `stock` how many pieces there are. */
export type LabelItem = { id: string; name: string; label: string; sku: string; barcode: string | null; price: number; epcs: number; stock: number; n: number | null }
const TOO_MANY = 2000
export const oneEach = (items: LabelItem[]) => items.map((i) => ({ ...i, n: 1 }))
export const forStock = (items: LabelItem[]) => items.map((i) => ({ ...i, n: i.stock }))
/** Which of the two the numbers on the screen are, or neither once someone typed other ones. */
export const howMany = (items: LabelItem[]) => (items.every((i) => i.n === 1) ? 'one' : items.every((i) => i.n === i.stock) ? 'stock' : 'own')

/** Barcode labels, or one label for each single piece with that piece's own EPC on it. */
export function LabelDialog({ items, flagged, onClose }: { items: LabelItem[]; flagged: boolean; onClose: () => void }) {
  const { store, can, today } = useSession()
  const [list, setList] = useState(items)
  const [old, setOld] = useState<'' | '39'>('')
  const [each, setEach] = useState<'' | 'epc'>('')
  const [roll, setRoll] = useState<'' | 'roll'>('')
  const [price, setPrice] = useState(false)
  const sheet = roll ? 'labels roll' : 'labels'
  const { print, paper } = usePrint()
  const run = useTry()
  const total = list.reduce((s, i) => s + (each ? i.epcs : i.n ?? 0), 0)
  const label = (i: LabelItem, key: string, epc?: string) => <div key={key} className="label-tag"><strong>{itemName(i)}</strong><Barcode value={i.barcode ?? i.sku} paper={roll ? 47 : 60} old={old === '39'} /><span className="no">{i.barcode ?? i.sku}</span>{i.barcode && i.barcode !== i.sku && <span>{i.sku}</span>}{epc && <span className="epc">EPC {epc}</span>}{price && <b>{rs(i.price)}</b>}</div>
  const go = async () => {
    const name = list.length === 1 ? `Labels ${list[0].sku}` : `Labels ${today}`
    if (!each) { print(name, <div className={sheet}>{list.flatMap((i) => Array.from({ length: i.n ?? 0 }, (_, k) => label(i, i.id + k)))}</div>); return }
    const out = []
    for (const i of list.filter((x) => x.epcs > 0))
      for (let page = 0; page * 200 < i.epcs; page++) {
        const d = await api<{ rows: { epc: string; status: string }[] }>('/rfid/tags' + query({ variantId: i.id, storeId: store, status: 'in-stock', page }))
        out.push(...d.rows.map((t) => label(i, t.epc, t.epc)))
      }
    print(name, <div className={sheet}>{out}</div>)
  }
  return (
    <Modal title="Print labels" width={600} onClose={onClose} footer={<><span className="grow muted">{plural(total, 'label')}, {roll ? 50 : 64} × 28 mm</span><Btn onClick={onClose}>Close</Btn><Btn look="primary" icon={<Printer size={17} />} disabled={total === 0 || total > TOO_MANY} onClick={() => run(go)}>Print</Btn></>}>
      <div className="stack">
        {flagged && <p className="muted small">These are the items you selected.</p>}
        {can('stock', 'rfid') && <div className="field"><span>What to print</span><Seg label="What to print" value={each} onChange={setEach} options={[['', 'Barcode labels'], ['epc', 'One for each piece, with its EPC']]} /></div>}
        {!each && can('stock') && <div className="field"><span>How many</span><Seg<string> label="How many" value={howMany(list)} onChange={(h) => setList(h === 'one' ? oneEach(list) : forStock(list))} options={[['one', '1 for each product'], ['stock', 'As many as in stock']]} /></div>}
        <div className="field"><span>Paper</span><Seg label="Paper" value={roll} onChange={setRoll} options={[['', 'A4 sheet, to cut out'], ['roll', 'Label printer, 50 × 28 mm']]} /></div>
        <div className="field"><span>Kind of barcode</span><Seg label="Kind of barcode" value={old} onChange={setOld} options={[['', 'Code 128 (shorter)'], ['39', 'Code 39 (as Retail Plus prints)']]} /></div>
        <Check checked={price} onChange={setPrice}>Print the price too</Check>
        {list.map((i) => <div key={i.id} className="row"><div className="grow"><div className="clip">{itemName(i)}</div><div className="small muted">{i.barcode ?? i.sku}{price && <>, {rs(i.price)}</>}</div></div>{each ? <span className="num">{i.epcs ? plural(i.epcs, 'EPC') : <span className="muted">No EPCs</span>}</span> : <div style={{ width: 86 }}><IntBox aria-label={`Labels for ${itemName(i)}`} value={i.n} onChange={(n) => setList(list.map((x) => (x === i ? { ...x, n } : x)))} /></div>}</div>)}
        {each && <p className="small muted">The EPC is printed as text. A reader finds the piece only when the same EPC is also written into an RFID tag.</p>}
        {total > TOO_MANY && <Notice kind="warn">Print up to 2,000 labels at a time.</Notice>}
      </div>
      {paper}
    </Modal>
  )
}
