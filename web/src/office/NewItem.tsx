import { useEffect, useRef, useState } from 'react'
import { Calculator, CircleHelp, Trash2 } from 'lucide-react'
import { api, messageOf, useApi } from '../lib/api'
import { cleanEpc } from '../lib/epc'
import { money, percent, plural, qty as showQty } from '../lib/format'
import { MOST, piecesIn, tagsMissing, type PieceRow, type Source } from '../lib/pieces'
import { Btn, Check, Field, FormModal, ItemPicker, itemName, Modal, MoneyBox, Notice, QtyBox, useToast } from '../lib/ui'
import { CategorySelect, type Category } from './category'
import { calc, itemBody, itemProblem, marginOf, newItem, newSize, TYPES, typeOf, type ItemForm, type SizeForm } from './item'
import { PieceRows } from './Pieces'
import { StoreField, useOneStore, useSession } from './session'

export type Rate = { id: string; name: string; rateBp: number; number: number; active: boolean }
/** The tax inside the price of an item with this tax rate: 0 where prices have none in them, null until it is known. */
export function useTaxInside(taxRateId: string): number | null {
  const { taxInside } = useSession()
  const { data } = useApi<Rate[]>(taxInside ? '/tax-rates' : null)
  return taxInside ? data?.find((t) => t.id === taxRateId)?.rateBp ?? null : 0
}
/** Retail Plus has two taxes to tick. Here one tax is chosen, and it says which of the two it is. */
export const rateName = (t: Rate) => (t.rateBp === 0 ? t.name : `Tax ${t.number}: ${t.name}, ${percent(t.rateBp)}`)

/** NEW ITEM ENTRY. Save keeps the window open for the next item, Exit closes it. */
export function NewItem({ first, onClose, onSaved }: { first?: ItemForm; onClose: () => void; onSaved: (name: string) => void }) {
  const { can } = useSession()
  const { data: categories, reload: newCategories } = useApi<Category[]>('/categories')
  const { data: rates } = useApi<Rate[]>('/tax-rates')
  const { data: suppliers } = useApi<{ id: string; name: string; active: boolean }[]>('/suppliers')
  const { data: kinds } = useApi<string[]>('/sub-categories')
  const [f, set] = useState<ItemForm>(() => first ?? newItem())
  const [type, setType] = useState(() => (first ? typeOf({ ...first, sizes: first.variants.length }) : 'STOCK'))
  const [margin, setMargin] = useState(false) // whether to show it
  const [sizes, setSizes] = useState('')
  const [colours, setColours] = useState('')
  const [from, setFrom] = useState<Source>('read')
  const [tags, setTags] = useState<Record<string, PieceRow[]>>({}) // the pieces of each size
  const [reading, setReading] = useState('')
  const [storeId, setStoreId] = useOneStore()
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const [done, setDone] = useState('')
  const [open, setOpen] = useState<'calc' | 'help' | 'dept' | null>(null)
  const form = useRef<HTMLFormElement>(null)
  const say = useToast()
  const put = (p: Partial<ItemForm>) => { set((x) => ({ ...x, ...p })); setError('') }
  const taxBp = useTaxInside(f.taxRateId)
  const v = f.variants[0], matrix = type === 'MATRIX', goods = f.kind === 'standard', kit = f.kind === 'bundle'
  const putV = (p: Partial<SizeForm>) => put({ variants: f.variants.map((x, i) => (matrix || i === 0 ? { ...x, ...p } : x)) })
  const putOne = (key: string, p: Partial<SizeForm>) => put({ variants: f.variants.map((x) => (x.key === key ? { ...x, ...p } : x)) })
  const made = marginOf(v.price, v.cost, taxBp)
  const mayStock = goods && can('stock'), stock = mayStock && !f.trackExpiry && !f.serialized
  const counted = f.variants.reduce((n, x) => n + (x.inStock ?? 0), 0)
  // Every piece that is entered needs its EPC.
  const lots = stock ? f.variants.map((x) => ({ x, n: piecesIn(x.inStock, f.soldByWeight) })).filter((l) => l.n > 0) : []
  const lot = lots.find((l) => l.x.key === reading) ?? lots[0]
  const unread = (l: (typeof lots)[number]) => tagsMissing(tags[l.x.key] ?? [], l.n, from)
  const sizeName = (x: SizeForm) => x.label.trim() || 'This item'
  // The usual choices are made already: the first department, and the tax most items have.
  useEffect(() => { if (categories?.[0] && !f.categoryId) set((x) => ({ ...x, categoryId: x.categoryId || categories[0].id })) }, [categories, f.categoryId])
  useEffect(() => { const usual = rates?.filter((r) => r.active).sort((a, b) => a.number - b.number || b.rateBp - a.rateBp)[0]; if (usual && !f.taxRateId) set((x) => ({ ...x, taxRateId: x.taxRateId || usual.id })) }, [rates, f.taxRateId])

  const choose = (t: string) => { setType(t); put({ ...TYPES.find(([k]) => k === t)![2], contents: [], variants: t === 'MATRIX' ? f.variants : [f.variants[0]] }) }
  // "S, M, L" and "Red, Blue" make six lines, each with its own SKU.
  const build = () => {
    const list = (t: string) => t.split(',').map((x) => x.trim()).filter(Boolean)
    const a = list(sizes), b = list(colours)
    const names = a.length && b.length ? a.flatMap((x) => b.map((y) => `${x} ${y}`)) : [...a, ...b]
    if (!names.length) { say('Type the sizes, the colours, or both, with commas between them.', true); return }
    if (names.length > 200) { say('That makes more than 200 lines. Use fewer sizes or colours.', true); return }
    put({ variants: names.map((label, i) => newSize({ ...v, id: null, label, sku: v.sku ? `${v.sku.replace(/-\d+$/, '')}-${i + 1}` : '', barcode: '', inStock: null })) })
  }
  const save = async () => {
    if (busy) return
    const wrong = itemProblem(f) || (matrix && f.variants.some((x) => !x.label.trim()) ? 'Make the sizes and colours first.' : '')
    if (wrong) { setError(wrong); return }
    if (stock && !f.soldByWeight && f.variants.some((x) => x.inStock && x.inStock % 1000)) { setError('Type a whole number of pieces, so each one can have its EPC.'); return }
    const big = lots.find((l) => l.n > MOST), left = lots.find((l) => unread(l) > 0)
    if (big) { setError(`At most ${showQty(MOST * 1000)} pieces go in at a time. Save it with fewer, then press “Add stock” for the rest.`); return }
    if (left) { setReading(left.x.key); setError(`${sizeName(left.x)} needs the EPC of each piece. ${plural(unread(left), 'piece')} not read yet.`); return }
    setBusy(true); setError('')
    try {
      const r = await api<{ epcs: number }>('/products', { body: { ...itemBody({ ...f, variants: f.variants.map((x) => ({ ...x, inStock: stock ? x.inStock : null, tags: lots.some((l) => l.x === x) ? (tags[x.key] ?? []).map((r) => cleanEpc(r.epc) ?? r.epc.trim()).filter(Boolean) : undefined })) }), trackRfid: f.trackRfid && !f.soldByWeight && goods, giveEpcs: from === 'give' && lots.length > 0, stockStoreId: counted && stock ? storeId : null } })
      const text = `${f.name.trim()} was added${r.epcs ? `, and each piece has its own EPC (${plural(r.epcs, 'EPC')})` : ''}.`
      setDone(text); onSaved(f.name.trim())
      // Ready for the next one, with the same department, tax and supplier.
      set({ ...newItem(), categoryId: f.categoryId, subCategory: f.subCategory, taxRateId: f.taxRateId, suppliers: f.suppliers.map((s) => ({ ...s, code: '' })) })
      setType('STOCK'); setMargin(false); setSizes(''); setColours(''); setTags({}); setReading('')
      form.current?.querySelector<HTMLElement>('[data-first]')?.focus()
    } catch (e) { setError(messageOf(e)) } finally { setBusy(false) }
  }
  return (
    <Modal title="NEW ITEM ENTRY" width={860} onClose={onClose} footer={<><Btn look="quiet" icon={<CircleHelp size={17} />} onClick={() => setOpen('help')}>Help</Btn><span className="grow" /><Btn onClick={onClose}>Exit</Btn><Btn look="primary" busy={busy} onClick={save}>Save</Btn></>}>
      <form ref={form} className="stack new-item" noValidate onSubmit={(e) => { e.preventDefault(); void save() }}>
        {done && <Notice kind="good">{done} You can enter the next item now.</Notice>}
        <div className="need">
          <label htmlFor="ni-code">SKU</label><input id="ni-code" data-first="" className="input mono" maxLength={40} autoComplete="off" spellCheck={false} placeholder="Example: SAB-SHAMI-720" aria-describedby="ni-code-how" value={v.sku} onChange={(e) => putV({ sku: e.target.value.toUpperCase() })} onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); document.getElementById('ni-name')?.focus() } }} />
          <span className="muted small how" id="ni-code-how">Brand, item and size, with a dash between them. Usually 8 to 15 letters and numbers, at most 40.</span>
          <label htmlFor="ni-name">Description</label><input id="ni-name" className="input" maxLength={120} value={f.name} onChange={(e) => put({ name: e.target.value })} />
          <label htmlFor="ni-price">Regular Price</label><div className="row"><MoneyBox id="ni-price" value={v.price} onChange={(p) => putV({ price: p })} style={{ maxWidth: 160 }} /><Btn square aria-label="Calculator" title="Calculator" icon={<Calculator size={18} />} onClick={() => setOpen('calc')} /></div>
          <label htmlFor="ni-stock">Qty In Stock</label>{stock ? <div className="row wrap">{matrix && f.variants.length > 1 ? <span className="num">{showQty(counted)} in all sizes</span> : <QtyBox id="ni-stock" placeholder="0" value={v.inStock} onChange={(n) => putV({ inStock: n })} style={{ maxWidth: 160 }} />}{!f.soldByWeight && !lots.length && <span className="muted small">Each piece needs its EPC. The box to read them opens here.</span>}</div>
            : <span className="muted small">{!goods ? 'It has no stock to count.' : f.serialized ? 'Save it first. Then press “Add stock” and scan the serial numbers.' : f.trackExpiry ? 'Save it first. Then press “Add stock” and type the expiry date.' : 'Someone who may add stock enters it.'}</span>}
        </div>
        <p className="muted small">These four fields are the minimum. If the pack has a barcode, scan it into Barcode below. Without a SKU the system makes one.</p>
        {counted > 0 && stock && <StoreField label="Which store has this stock?" value={storeId} onChange={setStoreId} />}
        {lot && <div className="card pad stack tight">
          {lots.length > 1 && <Field label="Which size are you reading?"><select value={lot.x.key} onChange={(e) => setReading(e.target.value)}>{lots.map((l) => <option key={l.x.key} value={l.x.key}>{`${sizeName(l.x)}: ${from === 'read' ? `${l.n - unread(l)} of ${l.n} read` : plural(l.n, 'piece')}`}</option>)}</select></Field>}
          <PieceRows key={lot.x.key} must variantId="" storeId={storeId} n={lot.n} from={from} onFrom={setFrom} rows={tags[lot.x.key] ?? []} onRows={(r) => { setTags((t) => ({ ...t, [lot.x.key]: r })); setError('') }} /></div>}

        <div className="grid3">
          <Field label="Item Type"><select value={type} onChange={(e) => choose(e.target.value)}>{TYPES.map(([k, text]) => <option key={k} value={k}>{text}</option>)}</select></Field>
          <div className="field dept-field"><span>Department</span><div className="row"><CategorySelect label="Department" value={f.categoryId} onChange={(categoryId) => put({ categoryId })} categories={categories} /><Btn onClick={() => setOpen('dept')}>New</Btn></div></div>
          <Field label="Category"><input list="ni-kinds" maxLength={60} value={f.subCategory} onChange={(e) => put({ subCategory: e.target.value })} /></Field>
          <Field label="Supplier"><select value={f.suppliers[0]?.supplierId ?? ''} onChange={(e) => { const s = suppliers?.find((x) => x.id === e.target.value); put({ suppliers: s ? [{ supplierId: s.id, name: s.name, code: '', cost: null }] : [] }) }}><option value="">None</option>{suppliers?.filter((s) => s.active).map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}</select></Field>
          <Field label="Taxable"><select value={f.taxRateId} onChange={(e) => put({ taxRateId: e.target.value })}><option value="">Choose</option>{rates?.filter((t) => t.active).map((t) => <option key={t.id} value={t.id}>{rateName(t)}</option>)}</select></Field>
          {!matrix && <Field label="Size"><input maxLength={60} value={v.label} onChange={(e) => putV({ label: e.target.value })} /></Field>}
          {!kit && <Field label="Cost Each"><MoneyBox value={v.cost} onChange={(cost) => putV({ cost })} /></Field>}
          {!matrix && <Field label="Barcode" help="The number printed on the pack. Leave it empty if there is none."><input maxLength={60} placeholder="Ex: 8964001541226" value={v.barcode} onChange={(e) => putV({ barcode: e.target.value.trim() })} onKeyDown={(e) => { if (e.key === 'Enter') e.preventDefault() }} /></Field>}
          {goods && <Field label="Location"><input maxLength={40} placeholder="Shelf or bin" value={v.bin} onChange={(e) => putV({ bin: e.target.value })} /></Field>}
          {!kit && <Field label="Unit"><input maxLength={12} value={f.unit} onChange={(e) => put({ unit: e.target.value })} /></Field>}
          {!kit && <div className="field margin-field"><span>Gross Margin (%)</span><div className="row"><input className="input num" readOnly aria-label="Gross margin" placeholder="Price and cost" value={margin && made !== null && made >= 0 ? percent(made) : ''} /><Btn size="small" disabled={made === null} onClick={() => { if (made! < 0) { setMargin(false); setError(taxBp ? `At this price you lose money. ${percent(taxBp)} of tax comes out of it, and what is left is less than the cost.` : 'At this price you lose money. It is less than the cost.') } else { setError(''); setMargin(true) } }}>Calculate Margin</Btn></div></div>}
        </div>
        <datalist id="ni-kinds">{kinds?.map((k) => <option key={k} value={k} />)}</datalist>
        {goods && <Check checked={f.trackExpiry} onChange={(trackExpiry) => put({ trackExpiry })}>It has an expiry date</Check>}

        {matrix && <fieldset className="group"><legend>Matrix</legend>
          <div className="grid2"><Field label="Sizes" help="With commas: S, M, L"><input value={sizes} onChange={(e) => setSizes(e.target.value)} /></Field><Field label="Colours" help="With commas: Red, Blue"><input value={colours} onChange={(e) => setColours(e.target.value)} /></Field></div>
          <div><Btn size="small" onClick={build}>Make the sizes and colours</Btn></div>
          {f.variants.some((x) => x.label) && <div className="table-wrap" style={{ maxHeight: 280, overflow: 'auto' }}><table className="list"><thead><tr><th>Size or colour</th><th>SKU</th><th className="n">Price</th>{stock && <th className="n">In stock</th>}<th /></tr></thead><tbody>{f.variants.map((x) => <tr key={x.key}>
            <td><input className="input" aria-label="Size or colour" value={x.label} onChange={(e) => putOne(x.key, { label: e.target.value })} /></td><td><input className="input mono" aria-label={`SKU of ${x.label}`} placeholder="Automatic" value={x.sku} onChange={(e) => putOne(x.key, { sku: e.target.value.toUpperCase() })} /></td><td className="n"><MoneyBox aria-label={`Price of ${x.label}`} value={x.price} onChange={(p) => putOne(x.key, { price: p })} style={{ width: 100 }} /></td>
            {stock && <td className="n"><QtyBox aria-label={`In stock, ${x.label}`} placeholder="0" value={x.inStock} onChange={(n) => putOne(x.key, { inStock: n })} style={{ width: 84 }} /></td>}<td>{f.variants.length > 1 && <Btn size="small" look="quiet" square aria-label={`Remove ${x.label}`} icon={<Trash2 size={16} />} onClick={() => put({ variants: f.variants.filter((y) => y !== x) })} />}</td></tr>)}</tbody></table></div>}</fieldset>}
        {kit && <KitBox f={f} put={put} />}
        {error && <Notice kind="bad">{error}</Notice>}
        <button type="submit" hidden />
      </form>
      {open === 'calc' && <Calc first={v.price} onClose={() => setOpen(null)} onDone={(p) => { putV({ price: p }); setOpen(null) }} />}
      {open === 'dept' && <NewDepartment onClose={() => setOpen(null)} onDone={(id) => { newCategories(); put({ categoryId: id }) }} />}
      {open === 'help' && <Modal title="Help" width={480} onClose={() => setOpen(null)} footer={<Btn look="primary" data-first="" onClick={() => setOpen(null)}>OK</Btn>}><div className="stack tight help-text"><p>Type or scan the <b>SKU</b>, the shop's own code for this item, such as SAB-SHAMI-720, then the <b>description</b>, the <b>price</b> and how many are <b>in stock</b>. Everything else is optional.</p><p><b>Calculate Margin</b> shows how much of the price you keep after the cost.{!!taxBp && ' The tax is taken out first.'}</p><p>Choose <b>MATRIX</b> for clothes or shoes that come in sizes and colours, and <b>KIT</b> for several items sold as one.</p><p>Every piece in stock needs its <b>EPC</b>. Type how many there are, and the box to read them opens.</p></div></Modal>}
    </Modal>
  )
}

/** The items inside a kit. */
export function KitBox({ f, put, off }: { f: ItemForm; put: (p: Partial<ItemForm>) => void; off?: boolean }) {
  return (
    <fieldset className="group" disabled={off}><legend>Inside the kit</legend>
      {f.contents.map((c) => <div key={c.variantId} className="row"><span className="grow clip">{c.name}</span><div style={{ width: 90 }}><QtyBox aria-label={`How many ${c.name}`} value={c.qty} onChange={(q) => put({ contents: f.contents.map((x) => (x === c ? { ...x, qty: q } : x)) })} /></div><Btn look="quiet" square size="small" disabled={off} aria-label={`Remove ${c.name}`} icon={<Trash2 size={16} />} onClick={() => put({ contents: f.contents.filter((x) => x !== c) })} /></div>)}
      {!off && <ItemPicker placeholder="Add an item to the kit" onPick={(i) => { if (!f.contents.some((c) => c.variantId === i.id)) put({ contents: [...f.contents, { variantId: i.id, name: itemName(i), qty: 1000 }] }) }} />}
      <p className="muted small">Selling the kit takes these items out of stock. The kit has no stock of its own.</p>
    </fieldset>
  )
}

/** The little calculator beside the price. */
export function Calc({ first, onClose, onDone }: { first: number | null; onClose: () => void; onDone: (paisa: number) => void }) {
  const [text, setText] = useState(first ? String(first / 100) : '')
  const n = calc(text)
  const result = n === null || n < 0 || n > 10_000_000 ? null : Math.round(n * 100)
  return (
    <FormModal title="Calculator" action="Use it" width={330} disabled={result === null} onClose={onClose} save={async () => onDone(result!)}>
      <input className="input num" data-first="" aria-label="Sum" inputMode="decimal" autoComplete="off" value={text} onChange={(e) => setText(e.target.value)} style={{ fontSize: '1.2rem', textAlign: 'right' }} />
      <div className="display" aria-live="polite">{result === null ? '…' : money(result)}</div>
      <div className="keypad" style={{ gridTemplateColumns: 'repeat(4, 1fr)' }}>{['7', '8', '9', '/', '4', '5', '6', '*', '1', '2', '3', '-', '0', '.', '%', '+'].map((k) => <Btn key={k} onClick={() => setText(text + k)}>{{ '/': '÷', '*': '×', '-': '−' }[k] ?? k}</Btn>)}</div>
      <div><Btn size="small" onClick={() => setText('')}>Clear</Btn></div>
    </FormModal>
  )
}

function NewDepartment({ onClose, onDone }: { onClose: () => void; onDone: (id: string) => void }) {
  const [name, setName] = useState('')
  return <FormModal title="New department" width={380} disabled={!name.trim()} onClose={onClose} save={async () => { const r = await api<{ id: string }>('/categories', { body: { name, colour: '#0d7470' } }); onDone(r.id) }}><Field label="Name"><input data-first="" maxLength={60} value={name} onChange={(e) => setName(e.target.value)} /></Field></FormModal>
}
