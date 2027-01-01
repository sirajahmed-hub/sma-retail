'use client'
import { cleanCode, otherWriting } from './codes'
import { createContext, useCallback, useContext, useEffect, useId, useRef, useState, type ButtonHTMLAttributes, type ReactNode } from 'react'
import { createPortal, flushSync } from 'react-dom'
import { CircleAlert, CircleCheck, Info, Search, TriangleAlert, X } from 'lucide-react'
import { messageOf, useApi, query } from './api'
import { count, fileName, money, pageNumbers, parseMoney, parsePercent, parseQty, plural, qty as showQty } from './format'

// ---------- buttons ----------

type Look = 'primary' | 'pay' | 'danger' | 'quiet'
type BtnProps = Omit<ButtonHTMLAttributes<HTMLButtonElement>, 'onClick'> & { look?: Look; size?: 'small' | 'big'; icon?: ReactNode; square?: boolean; block?: boolean; busy?: boolean; onClick?: (e: React.MouseEvent) => unknown }

/** While its work is running the button shows a spinner and cannot be pressed twice. */
export function Btn({ look, size, icon, square, block, busy, className = '', children, onClick, ...rest }: BtnProps) {
  const [working, setWorking] = useState(false)
  const alive = useRef(true)
  useEffect(() => { alive.current = true; return () => { alive.current = false } }, [])
  const on = busy || working
  return (
    <button type="button" {...rest} aria-busy={on || undefined}
      className={['btn', look, size, square && 'icon', block && 'block', on && 'busy', className].filter(Boolean).join(' ')}
      onClick={(e) => {
        if (on) { e.preventDefault(); return }
        const r = onClick?.(e)
        if (r instanceof Promise) { setWorking(true); void r.finally(() => { if (alive.current) setWorking(false) }) }
      }}>
      {icon}{children}
    </button>
  )
}

export function Seg<T extends string>({ value, onChange, options, label }: { value: T; onChange: (v: T) => void; options: [T, string][]; label: string }) {
  return <div className="seg" role="group" aria-label={label}>{options.map(([v, text]) => <button key={v} type="button" aria-pressed={v === value} onClick={() => onChange(v)}>{text}</button>)}</div>
}

// ---------- fields ----------

export function Field({ label, help, children, className = '' }: { label: string; help?: string; children: ReactNode; className?: string }) {
  return <label className={'field ' + className}><span>{label}</span>{children}{help && <small>{help}</small>}</label>
}

export function Check({ checked, onChange, children, disabled }: { checked: boolean; onChange: (v: boolean) => void; children: ReactNode; disabled?: boolean }) {
  return <label className="check"><input type="checkbox" checked={checked} disabled={disabled} onChange={(e) => onChange(e.target.checked)} /><span>{children}</span></label>
}

/** A text box that holds a number. It keeps exactly what was typed and reports null while that is not a number. */
function NumberBox({ value, onChange, parse, show, ...rest }: { value: number | null; onChange: (v: number | null) => void; parse: (s: string) => number | null; show: (n: number) => string } & Omit<React.InputHTMLAttributes<HTMLInputElement>, 'value' | 'onChange'>) {
  const [text, setText] = useState(value === null ? '' : show(value))
  const last = useRef(value)
  useEffect(() => { if (value !== last.current) { last.current = value; setText(value === null ? '' : show(value)) } }, [value, show])
  return <input {...rest} className={'input num ' + (rest.className ?? '')} inputMode="decimal" autoComplete="off" value={text}
    onFocus={(e) => e.target.select()}
    onChange={(e) => { setText(e.target.value); const n = parse(e.target.value); last.current = n; onChange(n) }} />
}
type Num = { value: number | null; onChange: (v: number | null) => void } & Omit<React.InputHTMLAttributes<HTMLInputElement>, 'value' | 'onChange'>
const plainMoney = (n: number) => money(n).replace('−', '-')
const plainQty = (n: number) => showQty(n).replace('−', '-')
const plainPercent = (n: number) => String(n / 100)
const plainInt = (n: number) => String(n)
const parseInt0 = (s: string) => (/^\d{1,9}$/.test(s.trim()) ? Number(s) : null)
export const MoneyBox = (p: Num) => <NumberBox parse={parseMoney} show={plainMoney} {...p} />
export const QtyBox = (p: Num) => <NumberBox parse={parseQty} show={plainQty} {...p} />
export const PercentBox = (p: Num) => <NumberBox parse={parsePercent} show={plainPercent} {...p} />
export const IntBox = (p: Num) => <NumberBox parse={parseInt0} show={plainInt} {...p} inputMode="numeric" />

export function SearchBox({ value, onChange, placeholder, autoFocus, scan }: { value: string; onChange: (v: string) => void; placeholder: string; autoFocus?: boolean; /** A scan here shows the item, and the list stays as it was. */ scan?: boolean }) {
  return <div className="search"><Search size={18} aria-hidden /><input className="input" type="search" data-scan={scan ? 'item' : undefined} aria-label={placeholder} placeholder={placeholder} value={value} autoFocus={autoFocus} data-first={autoFocus ? "" : undefined} onChange={(e) => onChange(e.target.value)} />{!value && !autoFocus && <kbd aria-hidden>F2</kbd>}</div>
}

export type By = '' | 'sku' | 'barcode' | 'dept' | 'name' | 'supplier' | 'epc'
const ways: [By, string][] = [['', 'All'], ['sku', 'SKU'], ['barcode', 'Barcode'], ['dept', 'Dept'], ['name', 'Description'], ['supplier', 'Supplier'], ['epc', 'EPC']]
const looks: Record<By, string> = { '': 'SKU, barcode, description, dept or EPC', sku: 'SKU', barcode: 'Barcode', dept: 'Department', name: 'Description', supplier: 'Supplier', epc: 'EPC or serial number, or part of one' }
/** The search of every list of items: choose what to look in, then type or scan. */
export function FindBox({ q, by, onFind }: { q: string; by: By; onFind: (q: string, by: By) => void }) {
  return <div className="find"><span className="label">Find by</span><Seg label="Find by" value={by} onChange={(b) => onFind(q, b)} options={ways} /><SearchBox value={q} onChange={(t) => onFind(t, by)} placeholder={looks[by]} /></div>
}

export type Item = { soldByWeight?: boolean; serialized?: boolean; kind?: string; id: string; name: string; label: string; sku: string; barcode: string | null; price: number; cost: number | null; unit: string; onHand: number; trackExpiry: boolean; trackRfid: boolean; reorderQty: number }
export const itemName = (i: { name: string; label: string }) => (i.label ? `${i.name}, ${i.label}` : i.name)

/** Search for a product and pick it with the mouse, the keyboard or a barcode scanner. */
export function ItemPicker({ onPick, storeId, rfid, placeholder = 'Find a product, or scan its barcode', autoFocus }: { onPick: (i: Item) => void; storeId?: string; rfid?: boolean; placeholder?: string; autoFocus?: boolean }) {
  const [q, setQ] = useState('')
  const [at, setAt] = useState(-1)
  const code = cleanCode(q)
  const { data, loading } = useApi<Item[]>(code ? '/variants' + query({ q: code, storeId, rfid }) : null)
  const list = code ? (data ?? []) : []
  const id = useId()
  const pick = (i: Item) => { onPick(i); setQ(''); setAt(-1) }
  // The only item that fits needs no choosing. With more of them, Enter goes to the first and the next Enter takes it.
  const mark = at < 0 && list.length === 1 && !loading ? 0 : at
  const exact = list.find((i) => i.barcode?.toUpperCase() === code || i.barcode === otherWriting(code) || i.sku === code)
  // A scanner presses Enter before the list is here. The item is picked as soon as it comes.
  const [waits, setWaits] = useState(false)
  useEffect(() => { if (waits && !loading) { setWaits(false); if (exact) pick(exact) } }, [waits, loading]) // eslint-disable-line
  return (
    <div style={{ position: 'relative' }}>
      <div className="search"><Search size={18} aria-hidden />
        <input className="input" data-scan="pick" role="combobox" aria-expanded={list.length > 0} aria-controls={id} aria-label={placeholder} placeholder={placeholder} value={q} autoFocus={autoFocus} data-first={autoFocus ? "" : undefined} autoComplete="off"
          onChange={(e) => { setQ(e.target.value); setAt(-1) }}
          onKeyDown={(e) => {
            if (e.key === 'ArrowDown') { e.preventDefault(); setAt((a) => Math.min(a + 1, list.length - 1)) }
            if (e.key === 'ArrowUp') { e.preventDefault(); setAt((a) => Math.max(a - 1, 0)) }
            if (e.key === 'Enter') { e.preventDefault(); if (loading) setWaits(!!code); else if (exact ?? list[mark]) pick(exact ?? list[mark]); else if (list.length) setAt(0) }
            if (e.key === 'Escape' && q) { e.stopPropagation(); e.preventDefault(); setQ('') }
          }} />
      </div>
      {q.trim() && (
        <div id={id} role="listbox" className="card picks">
          {list.map((i, n) => (
            <button key={i.id} role="option" aria-selected={n === mark} type="button" className="btn quiet block" style={{ justifyContent: 'space-between', background: n === mark ? 'var(--well)' : undefined, color: 'var(--ink)' }} onMouseEnter={() => setAt(n)} onClick={() => pick(i)}>
              <span className="clip">{itemName(i)} <span className="muted small">{i.sku}</span></span><span className="muted small num">{showQty(i.onHand)} in stock</span>
            </button>
          ))}
          {!loading && list.length === 0 && <p className="muted small" style={{ padding: 12 }}>Nothing matches “{q}”.</p>}
          {loading && list.length === 0 && <p className="muted small" style={{ padding: 12 }}>Looking…</p>}
        </div>
      )}
    </div>
  )
}

// ---------- messages ----------

export function Notice({ kind = 'info', children }: { kind?: 'info' | 'warn' | 'bad' | 'good'; children: ReactNode }) {
  const Icon = kind === 'good' ? CircleCheck : kind === 'info' ? Info : kind === 'warn' ? TriangleAlert : CircleAlert
  return <div className={'notice ' + kind} role={kind === 'bad' ? 'alert' : 'status'}><Icon size={17} aria-hidden /><div className="grow">{children}</div></div>
}
export function Tag({ kind = '', icon, children }: { kind?: '' | 'good' | 'warn' | 'bad' | 'info'; icon?: ReactNode; children: ReactNode }) {
  return <span className={'tag ' + kind}>{icon}{children}</span>
}
export function Empty({ icon, children, action }: { icon?: ReactNode; children: ReactNode; action?: ReactNode }) {
  return <div className="empty">{icon}<div>{children}</div>{action}</div>
}

type Toast = { id: number; text: string; bad?: boolean }
const ToastContext = createContext<(text: string, bad?: boolean) => void>(() => {})
export const useToast = () => useContext(ToastContext)
export function Toasts({ children }: { children: ReactNode }) {
  const [list, set] = useState<Toast[]>([])
  const next = useRef(1)
  const box = useRef<HTMLDivElement>(null)
  const say = useCallback((text: string, bad?: boolean) => {
    const id = next.current++
    set((l) => [...l.slice(-2), { id, text, bad }])
    setTimeout(() => set((l) => l.filter((t) => t.id !== id)), bad ? 6500 : 3200)
  }, [])
  useEffect(() => {
    // A popover is drawn above open dialogs, so a message is never hidden behind one.
    const el = box.current
    if (!el?.showPopover) return
    if (el.matches(':popover-open')) el.hidePopover()
    if (list.length) el.showPopover()
  }, [list])
  return (
    <ToastContext.Provider value={say}>
      {children}
      <div ref={box} popover="manual" className="toasts" role="status" aria-live="polite">
        {list.map((t) => <div key={t.id} className={'toast' + (t.bad ? ' bad' : '')}>{t.bad ? <CircleAlert size={18} /> : <CircleCheck size={18} />}{t.text}</div>)}
      </div>
    </ToastContext.Provider>
  )
}

/** Runs something, shows its refusal as a message, and says whether it worked. */
export function useTry() {
  const say = useToast()
  return useCallback(async (work: () => Promise<unknown>, done?: string) => {
    try { await work(); if (done) say(done); return true } catch (e) { say(messageOf(e), true); return false }
  }, [say])
}

// ---------- dialogs ----------

export function Modal({ title, onClose, children, footer, width, fixed, corner }: { title: string; onClose: () => void; children: ReactNode; footer?: ReactNode; width?: number; fixed?: boolean
  /** What stands at the right of the title, such as "1 of 30" with its arrows. */
  corner?: ReactNode }) {
  const ref = useRef<HTMLDialogElement>(null)
  const id = useId()
  useEffect(() => {
    const d = ref.current
    if (d && !d.open) {
      d.showModal()
      // React focuses an autoFocus data-first field before the dialog is open, where that does nothing. Fields marked data-first get it here.
      d.querySelector<HTMLElement>('[data-first]:not(:disabled)')?.focus()
    }
    return () => d?.close()
  }, [])
  return createPortal(
    <dialog ref={ref} className="modal" aria-labelledby={id} style={{ ['--w' as string]: width ? width + 'px' : undefined }}
      onCancel={(e) => { e.preventDefault(); if (!fixed) onClose() }}>
      <header><h2 id={id}>{title}</h2>{corner && <div className="row corner">{corner}</div>}{!fixed && <Btn look="quiet" size="small" square aria-label="Close" icon={<X size={19} />} onClick={onClose} />}</header>
      <div className="body">{children}</div>
      {footer && <footer>{footer}</footer>}
    </dialog>, document.body)
}

/** A dialog around a form: Enter saves, refusals are shown inside, and it closes only when saving worked. Return 'stay' to keep it open. With `missing`, the button waits and those words beside it say what for. */
export function FormModal({ title, onClose, save, action = 'Save', look = 'primary', width, children, missing, disabled = !!missing }: { title: string; onClose: () => void; save: () => Promise<unknown>; action?: string; look?: Look; width?: number; children: ReactNode; missing?: string; disabled?: boolean }) {
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const id = useId()
  return (
    <Modal title={title} onClose={onClose} width={width} footer={<>{missing && <span className="grow small muted" role="status">{missing}</span>}<Btn onClick={onClose}>Cancel</Btn><Btn look={look} type="submit" form={id} busy={busy} disabled={disabled}>{action}</Btn></>}>
      <form id={id} className="stack" noValidate onSubmit={async (e) => {
        e.preventDefault()
        if (busy || disabled) return
        setBusy(true); setError('')
        try { if ((await save()) !== 'stay') onClose() } catch (x) { setError(messageOf(x)) } finally { setBusy(false) }
      }}>
        {children}
        {error && <Notice kind="bad">{error}</Notice>}
      </form>
    </Modal>
  )
}

export function Confirm({ title, children, action, onYes, onClose, look = 'danger' }: { title: string; children: ReactNode; action: string; onYes: () => Promise<unknown>; onClose: () => void; look?: Look }) {
  return <FormModal title={title} onClose={onClose} save={onYes} action={action} look={look} width={440}>{children}</FormModal>
}

// ---------- tables ----------

export type Col<T> = { head: string; n?: boolean; cell: (row: T) => ReactNode; width?: number | string; tint?: boolean
  /** What "Find by" must say for this column to come first. With `only`, it is not shown otherwise. */
  by?: By; only?: boolean }
/** The columns for one way of finding: what is searched in comes first, with a tint. */
export function colsBy<T>(cols: Col<T>[], by: By): Col<T>[] {
  const first = by ? cols.find((c) => c.by === by) : undefined
  return [...(first ? [{ ...first, tint: true }] : []), ...cols.filter((c) => c !== first && !c.only)]
}
type TableProps<T> = {
  rows: T[] | undefined; cols: Col<T>[]; rowKey: (r: T) => string; onRow?: (r: T) => void; loading?: boolean; error?: string; empty: ReactNode; off?: (r: T) => boolean; foot?: ReactNode
  /** What the rows are called under the list. */
  what?: [string, string]
  /** What is looked for, such as the search and the dates. Another search starts at the first page again. */
  about?: string
  /** One document, such as the lines of a receipt. It is shown whole. */
  all?: boolean
}
/** A list. Longer than ten rows it comes in pages, but on paper it is always complete. */
export function Table<T>({ rows: every, cols, rowKey, onRow, loading, error, empty, off, foot, what = ['row', 'rows'], about = '', all }: TableProps<T>) {
  const [at, setAt] = useState({ page: 0, about })
  const onPaper = useOnPaper()
  const long = !all && !!every && every.length > PAGE
  const page = long && at.about === about ? Math.min(at.page, Math.ceil(every.length / PAGE) - 1) : 0
  const rows = long && !onPaper ? every.slice(page * PAGE, (page + 1) * PAGE) : every
  if (error) return <div className="body" style={{ padding: 18 }}><Notice kind="bad">{error}</Notice></div>
  return (<>
    <div className="table-wrap" aria-busy={loading}>
      {loading && <div className="loading" />}
      {rows && rows.length > 0 && (
        <table className="list">
          <thead><tr>{cols.map((c, i) => <th key={i} scope="col" className={(c.n ? 'n' : '') + (c.tint ? ' tint' : '')} style={{ width: c.width }}>{c.head}</th>)}</tr></thead>
          <tbody>
            {rows.map((r) => (
              <tr key={rowKey(r)} className={[onRow && 'link', off?.(r) && 'off'].filter(Boolean).join(' ')} tabIndex={onRow ? 0 : undefined}
                onClick={onRow && ((e) => { if (!(e.target as HTMLElement).closest('button, a, input')) onRow(r) })} onKeyDown={onRow && ((e) => { if (e.key === 'Enter' && e.target === e.currentTarget) onRow(r) })}>
                {cols.map((c, i) => <td key={i} className={(c.n ? 'n' : '') + (c.tint ? ' tint' : '')}>{c.cell(r)}</td>)}
              </tr>
            ))}
          </tbody>
          {foot && <tfoot>{foot}</tfoot>}
        </table>
      )}
      {rows && rows.length === 0 && !loading && (typeof empty === 'string' ? <Empty>{empty}</Empty> : empty)}
      {!rows && loading && <div style={{ height: 180 }} />}
    </div>
    {long && <Pager page={page} total={every.length} what={what} onPage={(p) => setAt({ page: p, about })} />}
  </>)
}

/** True while the browser prints the page. */
function useOnPaper() {
  const [on, setOn] = useState(false)
  useEffect(() => {
    const start = () => flushSync(() => setOn(true)), end = () => setOn(false)
    window.addEventListener('beforeprint', start); window.addEventListener('afterprint', end)
    return () => { window.removeEventListener('beforeprint', start); window.removeEventListener('afterprint', end) }
  }, [])
  return on
}

/** How many rows a page of a list has. */
export const PAGE = 10
/** Under a list that comes in pages: how many there are, and the pages to press. */
export function Pager({ page, total, what, onPage, note }: { page: number; total: number; what: [string, string]; onPage: (p: number) => void; note?: ReactNode }) {
  const pages = Math.max(1, Math.ceil(total / PAGE)), gone = page >= pages
  useEffect(() => { if (gone) onPage(pages - 1) }, [gone]) // eslint-disable-line -- the last rows of the last page were sold or removed
  if (!total) return null
  const from = page * PAGE + 1
  return (
    <nav className="pager no-print" aria-label="Pages">
      <span className="num"><b>{count(from)} to {count(Math.min(total, from + PAGE - 1))}</b> of {plural(total, ...what)}</span>{note}
      {pages > 1 && <div className="row">
        <Btn size="small" disabled={page === 0} onClick={() => onPage(page - 1)}>Back</Btn>
        {pageNumbers(page, pages).map((p, i) => (p === null ? <span key={'gap' + i} className="muted">…</span> : <Btn key={p} size="small" look={p === page ? 'primary' : 'quiet'} aria-label={`Page ${p + 1}`} aria-current={p === page ? 'page' : undefined} onClick={() => onPage(p)}>{count(p + 1)}</Btn>))}
        <Btn size="small" disabled={page >= pages - 1} onClick={() => onPage(page + 1)}>Next</Btn></div>}
    </nav>
  )
}

// ---------- printing ----------

/** While something is printed the page is called after it, because the browser saves a PDF under the name of the page. Gives back how to undo it. */
function called(name: string) {
  const before = document.title
  document.title = fileName(name) || before
  return () => { document.title = before }
}
/** Prints the page as it is. "name" is what the file is called when it is saved as a PDF. */
export function printPage(name: string) {
  const undo = called(name)
  window.addEventListener('afterprint', undo, { once: true })
  window.print()
}

/** Prints one thing (a receipt or labels) instead of the whole page. Its name, such as the receipt number, is what a saved PDF is called. */
export function usePrint() {
  const [sheet, set] = useState<{ name: string; what: ReactNode } | null>(null)
  useEffect(() => {
    if (!sheet) return
    document.body.classList.add('printing')
    let undo = () => {}
    const done = () => { document.body.classList.remove('printing'); set(null) }
    window.addEventListener('afterprint', done, { once: true })
    const t = setTimeout(() => { undo = called(sheet.name); window.print() }, 60) // named at the last moment, as the till also names its page
    return () => { clearTimeout(t); window.removeEventListener('afterprint', done); document.body.classList.remove('printing'); undo() }
  }, [sheet])
  const root = document.getElementById('root')
  const print = useCallback((name: string, what: ReactNode) => set({ name, what }), [])
  return { print, paper: sheet && root ? createPortal(<div className="paper">{sheet.what}</div>, root) : null }
}
