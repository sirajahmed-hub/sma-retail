import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { ArrowDownAZ, ArrowDownToLine, ArrowUpToLine, Check, ChevronLeft, ChevronRight, CircleHelp, Columns2, ListChecks, Minus, Search, X } from 'lucide-react'
import { api, messageOf, query, useApi } from '../lib/api'
import { count, plural } from '../lib/format'
import { Grid, gridKey, pageOf, unmarked, useRows, type GridCol } from '../lib/grid'
import { useLive } from '../lib/live'
import { useNavigate } from '../lib/nav'
import { AS_TOLD, isPicked, NOTHING, onlyThese, pageBox, sendTicks, ticksSaved, turned, type How } from '../lib/pick'
import { Btn, Check as Tick, FormModal, Modal, Notice, PAGE as ROWS, SearchBox, Seg, useToast, useTry } from '../lib/ui'

// The frame all the office windows of Retail Plus share: a row of tools, tabs, and the Browse sheet with its flags.

type Choice = [text: string, act: () => void, on?: boolean]
export type Tool = { text: string; icon: ReactNode; act?: () => void; menu?: Choice[]; off?: boolean; on?: boolean; title?: string }

export function Toolbar({ tools }: { tools: (Tool | false | null | undefined)[] }) {
  const [open, setOpen] = useState<string | null>(null)
  const bar = useRef<HTMLDivElement>(null)
  useEffect(() => {
    if (!open) return
    const away = (e: Event) => { if (e instanceof KeyboardEvent ? e.key === 'Escape' : !(e.target as HTMLElement).closest('.tool-menu, .tool')) setOpen(null) }
    window.addEventListener('pointerdown', away); window.addEventListener('keydown', away)
    return () => { window.removeEventListener('pointerdown', away); window.removeEventListener('keydown', away) }
  }, [open])
  return (
    <div className="toolbar no-print" role="toolbar" ref={bar}>{tools.filter((t): t is Tool => !!t).map((t) => (
      <div key={t.text} className="tool-cell">
        <button type="button" className="tool" disabled={t.off} title={t.title} aria-pressed={t.on} aria-haspopup={t.menu ? 'menu' : undefined} aria-expanded={t.menu ? open === t.text : undefined} onClick={() => (t.menu ? setOpen(open === t.text ? null : t.text) : t.act?.())}>{t.icon}<span>{t.text}</span></button>
        {t.menu && open === t.text && <div className="tool-menu card" role="menu">{t.menu.map(([text, act, on]) => <button key={text} type="button" role="menuitemradio" aria-checked={!!on} onClick={() => { setOpen(null); act() }}><i aria-hidden>{on ? '✓' : ''}</i>{text}</button>)}</div>}
      </div>))}</div>
  )
}

export type Flagged = { id: string; flagged: boolean }
type Show = [key: string, text: string]
/** What a Browse tab looks like: where its rows come from, its columns, and what can be searched, shown and flagged. */
export type Sheet<T> = { path: string; kind: 'items' | 'clients' | 'suppliers' | 'invoices'; cols: GridCol<T>[]; sort: string; desc?: boolean; by: Show[]; front?: Record<string, string[]>; show: Show[]; extra?: Record<string, string | undefined>; shape?: (d: never) => T[]; mayFlag: boolean; name: [string, string] }

/** The columns that come to the front for one way of finding. They have its name, unless the sheet says otherwise. */
export const frontOf = (sheet: Pick<Sheet<never>, 'front'> & { cols: { key: string }[] }, by: string) => (!by ? [] : (sheet.front?.[by] ?? [by]).filter((k) => sheet.cols.some((c) => c.key === k)))
/** The list is in the order of what is searched in. */
export const orderFor = (sheet: Pick<Sheet<never>, 'front' | 'sort' | 'desc'> & { cols: { key: string; sort?: boolean }[] }, by: string) => {
  const key = frontOf(sheet, by)[0]
  return key && sheet.cols.find((c) => c.key === key)?.sort !== false ? { sort: key, desc: false } : { sort: sheet.sort, desc: !!sheet.desc }
}

const PAGE = 100
/** The most rows that can be selected in one go. */
const MOST_PICKED = 5000
/** @param live The rows keep up with sales by themselves. Only for while the list is what is being looked at. */
export function useSheet<T extends Flagged, D extends { total: number } = { total: number }>(sheet: Sheet<T>, first: { q?: string; show?: string; by?: string; /** Opens the first record at once. */ open?: boolean } = {}, live = false) {
  const [find, setFind] = useState({ q: first.q ?? '', by: first.by ?? '' })
  const [show, setShow] = useState(first.show ?? '')
  const [order, setOrder] = useState(() => orderFor(sheet as never, first.by ?? ''))
  // Nothing is marked until someone does it, so nothing is deleted or changed that nobody chose.
  const [at, setAt] = useState(first.open ? 0 : unmarked())
  const [split, setSplit] = useState(false)
  const [sel, setSel] = useState(AS_TOLD)
  // Where a selection with Shift starts, and the row it was last taken to.
  const anchor = useRef<{ i: number; id?: string } | null>(null), end = useRef(-1), turn = useRef(0)
  const path = sheet.path + query({ q: find.q.trim(), by: find.by, show, ...order, ...sheet.extra })
  // A sale can move every row. The mark goes along with its own record.
  const marked = useRef<string | undefined>(undefined), where = useRef(0)
  const rows = useRows<T, D>(path, sheet.shape as never, PAGE, (pages) => {
    for (const [p, list] of pages) { const i = list.findIndex((r) => r.id === anchor.current?.id); if (i >= 0) anchor.current!.i = p * PAGE + i }
    for (const [p, list] of pages) { const i = list.findIndex((r) => r.id === marked.current); if (i >= 0) { if (end.current === where.current) end.current = p * PAGE + i; setAt(p * PAGE + i); return } }
  })
  useLive(rows.refresh, live)
  const run = useTry()
  const say = useToast()
  const calm = useRef(rows.fresh)
  useEffect(() => { if (calm.current === rows.fresh) setSel(AS_TOLD); calm.current = rows.fresh }, [rows.info]) // eslint-disable-line
  // The only one that fits what was typed needs no choosing.
  const mark = at >= 0 ? Math.min(at, Math.max(0, rows.total - 1)) : find.q.trim() && rows.total === 1 ? 0 : at
  const raw = rows.row(mark)
  marked.current = raw?.id; where.current = mark
  useEffect(() => { anchor.current = null }, [path])
  const row = useCallback((i: number) => { const r = rows.row(i), on = !!r && isPicked(sel, r); return r && r.flagged !== on ? { ...r, flagged: on } : r }, [rows.row, sel])
  const told = (rows.info as { ticked?: number } | undefined)?.ticked ?? 0, picked = sel.n ?? told
  const look = useCallback((p: Partial<typeof find>) => { setFind((f) => ({ ...f, ...p })); if (p.by !== undefined) setOrder(orderFor(sheet as never, p.by)); setAt(unmarked()) }, [sheet])
  // What could not be saved is not shown as selected either.
  const send = useCallback(async (body: object, whole: boolean) => { const ok = await run(() => sendTicks(sheet.kind, () => api('/flags', { body: { kind: sheet.kind, ...body } }), whole)); if (!ok) { setSel(AS_TOLD); rows.reload() } return ok }, [run, sheet.kind, rows.reload])
  const flag = useCallback((r: T) => { turn.current++; setSel((s) => turned(s, r.id, !r.flagged, told)); void send({ on: !r.flagged, ids: [r.id] }, false) }, [send, told])
  const only = (ids: string[]) => { setSel(onlyThese(ids)); void send({ on: true, ids, only: true }, true) }
  const none = () => { turn.current++; if (picked) { setSel(NOTHING); void send({ on: false }, true) } }
  /** The ids of these rows. Those that are not on the screen yet are asked for. */
  const idsOf = async (from: number, to: number) => {
    const here = Array.from({ length: to - from + 1 }, (_, k) => rows.row(from + k)?.id)
    return here.every(Boolean) ? (here as string[]) : (await allRows<T>(path, to - from + 1, sheet.shape as never, from)).map((r) => r.id)
  }
  const range = async (a: number, b: number) => {
    const n = ++turn.current, from = Math.min(a, b), to = Math.max(a, b)
    if (to - from >= MOST_PICKED) { say(`At most ${count(MOST_PICKED)} can be selected at a time.`, true); return }
    const here = Array.from({ length: to - from + 1 }, (_, k) => rows.row(from + k)?.id)
    if (here.every(Boolean)) only(here as string[])
    else await run(async () => { const ids = await idsOf(from, to); if (n === turn.current) only(ids) })
  }
  /** Goes to a row and selects as Excel does. `go` is for a window that does not leave a record with changes. */
  const pick = (i: number, how: How, go: (i: number) => void = setAt) => {
    if (how !== 'look' && sheet.mayFlag) {
      const r = row(i), start = (how === 'grow' && end.current !== mark ? null : anchor.current?.i) ?? (mark < 0 ? i : mark)
      if (how === 'to' || how === 'grow') { if (!anchor.current || start === mark) anchor.current = { i: start, id: rows.row(start)?.id }; void range(start, i) }
      else {
        if (how === 'one') none()
        else if (r && how === 'add' && !picked && raw && i !== mark) { turn.current++; only([raw.id, r.id]) }
        else if (r) flag(r)
        anchor.current = { i, id: r?.id }
      }
      end.current = i
      // Its box was cleared, so it does not stay yellow either.
      if (how === 'box' && r?.flagged) { go(unmarked(pageOf(i, rows.total))); return }
    }
    go(i)
  }
  const unmark = () => setAt((a) => unmarked(pageOf(a, rows.total)))
  /** Selects the rows of one page, or clears them. What is selected on other pages stays. */
  const flagPage = (from: number, to: number, on: boolean) => {
    const change = Array.from({ length: to - from }, (_, k) => row(from + k)).filter((r): r is T => !!r && r.flagged !== on)
    if (!change.length) return
    turn.current++
    anchor.current = null
    setSel((s) => change.reduce((x, r) => turned(x, r.id, on, told), s))
    void send({ on, ids: change.map((r) => r.id) }, false)
    if (!on) unmark()
  }
  /** Selects everything found, or nothing at all. */
  const flagAll = async (on: boolean) => {
    if (!on) { none(); unmark(); return }
    const n = rows.total, plain = !show && n > PAGE
    if (!n) return
    if (!plain && n > MOST_PICKED) { say(`At most ${count(MOST_PICKED)} can be selected at a time.`, true); return }
    turn.current++
    // A long list is ticked by the server. A list that shows only some, such as what is out of stock, goes by its own rows.
    if (await run(async () => { const body = plain ? { on: true, q: find.q.trim() || null, by: find.by || null } : { on: true, ids: await idsOf(0, n - 1) }; await sendTicks(sheet.kind, () => api('/flags', { body: { kind: sheet.kind, ...body } })) })) rows.reload()
  }
  return {
    sheet, rows, row, at: mark, setAt: setAt as (i: number) => void, current: raw ? row(mark) : undefined, find, look, show, setShow: (s: string) => { setShow(s); setAt(unmarked()) }, unmark,
    order, sortBy: (sort: string) => { setOrder((o) => ({ sort, desc: o.sort === sort && !o.desc })); setAt(unmarked()) }, split, setSplit, flag, flagPage, flagAll, pick, picked, path, reload: rows.reload,
  }
}
export type SheetState<T extends Flagged, D extends { total: number } = { total: number }> = ReturnType<typeof useSheet<T, D>>

/** The tools every window has. The window adds its own between them. */
export function commonTools<T extends Flagged, D extends { total: number }>(s: SheetState<T, D>, o: { locked: boolean; onFind: () => void; onHelp: () => void }) {
  return {
    flags: { text: 'Select', icon: <ListChecks size={19} />, title: 'Select rows to delete, print or change them together', menu: [
      ...(s.sheet.mayFlag ? [['Select everything found', () => void s.flagAll(true)], ['Select nothing', () => void s.flagAll(false)]] as Choice[] : []),
      ...s.sheet.show.map(([k, text]): Choice => [`Show ${text.toLowerCase()}`, () => s.setShow(k), s.show === k])] } as Tool,
    find: { text: 'Find', icon: <Search size={19} />, act: o.onFind, title: 'Find (F2)' } as Tool,
    sort: { text: 'Sort', icon: <ArrowDownAZ size={19} />, menu: s.sheet.cols.filter((c) => c.sort !== false && c.head.trim().length > 1).map((c): Choice => [c.head, () => s.sortBy(c.key), s.order.sort === c.key]) } as Tool,
    split: { text: 'Split', icon: <Columns2 size={19} />, act: () => s.setSplit(!s.split), on: s.split, title: 'Look at two places in the list at once' } as Tool,
    top: { text: 'Top', icon: <ArrowUpToLine size={19} />, act: () => s.setAt(0), off: o.locked || !s.rows.total, title: 'First record' } as Tool,
    bott: { text: 'Bott', icon: <ArrowDownToLine size={19} />, act: () => s.setAt(s.rows.total - 1), off: o.locked || !s.rows.total, title: 'Last record' } as Tool,
    help: { text: 'Help', icon: <CircleHelp size={19} />, act: o.onHelp } as Tool,
  }
}
/** Closes what is open: one record goes back to its list, and the list goes back to Home. */
export function CloseTool(toList?: () => void): Tool { const go = useNavigate(); return { text: 'Close', icon: <X size={19} />, act: toList ?? (() => go('/')), title: toList ? 'Back to the list' : 'Back to Home' } }

export const flagCol = <T extends Flagged,>(s: { flag: (r: T) => unknown; mayFlag: boolean; rowsOf: (from: number, to: number) => T[]; page: (from: number, to: number, on: boolean) => unknown }): GridCol<T> => ({
  key: 'flag', head: '✓', w: 38, mid: true, sort: false,
  top: (from, to) => {
    if (!s.mayFlag) return null
    const now = pageBox(s.rowsOf(from, to)), text = now === 'all' ? 'Clear this page' : 'Select this page'
    return <button type="button" className={'flag' + (now === 'none' ? '' : ' on')} role="checkbox" aria-checked={now === 'some' ? 'mixed' : now === 'all'} aria-label={text} title={text} onClick={() => s.page(from, to, now !== 'all')}>{now === 'all' ? <Check size={14} strokeWidth={3.5} aria-hidden /> : now === 'some' && <Minus size={14} strokeWidth={3.5} aria-hidden />}</button>
  },
  cell: (r) => <button type="button" tabIndex={-1} className={'flag' + (r.flagged ? ' on' : '')} disabled={!s.mayFlag} aria-label={r.flagged ? 'Take the tick off' : 'Tick this row'} aria-pressed={r.flagged} onDoubleClick={(e) => e.stopPropagation()} onClick={(e) => { if (!e.detail) s.flag(r) /* the mouse is seen to by the sheet, which also knows about Shift */ }}>{r.flagged && <Check size={14} strokeWidth={3.5} aria-hidden />}</button>,
})

/** The Browse tab: "Look For" at the top, the sheet under it, and a second pane when it is split. */
export function Browse<T extends Flagged, D extends { total: number }>({ s, onOpen, empty, top, foot, off }: { s: SheetState<T, D>; onOpen: () => void; empty: ReactNode; top?: ReactNode; foot?: ReactNode; off?: (r: T) => boolean }) {
  const { rows, sheet } = s
  const live = useRef(s); live.current = s
  const rowsOf = useCallback((from: number, to: number) => Array.from({ length: to - from }, (_, k) => live.current.row(from + k)).filter((r) => !!r), [])
  const cols = useMemo(() => { const front = frontOf(sheet as never, s.find.by); return [flagCol<T>({ flag: s.flag, mayFlag: sheet.mayFlag, rowsOf, page: (from, to, on) => live.current.flagPage(from, to, on) }), ...front.map((k) => sheet.cols.find((c) => c.key === k)!), ...sheet.cols.filter((c) => !front.includes(c.key))].map((c) => ({ ...c, tint: c.key === s.order.sort || front.includes(c.key) })) }, [s.flag, sheet, s.find.by, s.order.sort, rowsOf])
  const pane = (quiet: boolean) => <Grid paged={sheet.name} label={quiet ? `${sheet.name[1]}, second view` : sheet.name[1]} cols={cols} count={rows.total} row={s.row} at={s.at} onAt={(i, how) => s.pick(i, how, s.setAt)} select={sheet.mayFlag ? { n: s.picked, on: (r) => r.flagged, page: (from, to) => s.flagPage(from, to, true), all: () => void s.flagAll(true), none: () => void s.flagAll(false) } : undefined} onOpen={onOpen} sort={s.order.sort} desc={s.order.desc} onSort={s.sortBy} need={rows.need} fresh={rows.fresh} quiet={quiet} off={off} empty={rows.loading ? 'Looking…' : empty} />
  return (
    <div className="browse">
      {rows.error && <Notice kind="bad">{rows.error}</Notice>}
      <div className="look-for no-print">
        <span className="label">Look For</span>
        <div className="grow" onKeyDown={(e) => { const to = gridKey(e.key, s.at, rows.total, ROWS); if (to !== null) { e.preventDefault(); s.pick(to, e.shiftKey ? 'grow' : 'one', s.setAt) } else if (e.key === 'Enter') { e.preventDefault(); if (s.at >= 0) onOpen(); else if (rows.total) s.pick(-1 - s.at, 'one', s.setAt) } }}><SearchBox scan={sheet.kind === 'items'} value={s.find.q} onChange={(q) => s.look({ q })} placeholder={sheet.by.find(([k]) => k === s.find.by)?.[1] ?? 'Anything'} /></div>
        <span className="label">Find By</span><Seg label="Find by" value={s.find.by} onChange={(by) => s.look({ by })} options={sheet.by} />
      </div>
      {top}
      <div className={'panes fit' + (s.split ? ' two' : '')}>{pane(false)}{s.split && pane(true)}</div>
      {(s.show || foot) && <div className="browse-foot">{s.show && <><span>{sheet.show.find(([k]) => k === s.show)?.[1]}</span><button type="button" className="linkish" onClick={() => s.setShow('')}>Show all</button></>}<span className="grow" />{foot}</div>}
    </div>
  )
}

/** The window itself. Its tabs other than Browse show the one record that is marked. */
export function RecordWindow<K extends string>({ title, sub, tools, tabs, tab, onTab, nav, children }: { title: string; sub?: ReactNode; tools: (Tool | false | null | undefined)[]; tabs: [K, string, boolean?][]; tab: K; onTab: (k: K) => void; nav?: { at: number; total: number; go: (i: number) => void }; children: ReactNode }) {
  return (
    <section className="win" aria-label={title}>
      <header className="win-head"><h1>{title}</h1><span className="clip grow">{sub}</span>
        {nav && nav.total > 0 && tab !== tabs[0][0] && <span className="row" style={{ gap: 4 }}><Btn size="small" square aria-label="The one before" icon={<ChevronLeft size={17} />} disabled={nav.at === 0} onClick={() => nav.go(nav.at - 1)} /><span className="small num">{count(nav.at + 1)} of {count(nav.total)}</span><Btn size="small" square aria-label="The next one" icon={<ChevronRight size={17} />} disabled={nav.at >= nav.total - 1} onClick={() => nav.go(nav.at + 1)} /></span>}</header>
      <Toolbar tools={tools} />
      <div className="win-tabs no-print" role="tablist">{tabs.map(([k, text, off]) => <button key={k} type="button" role="tab" aria-selected={k === tab} disabled={off} onClick={() => onTab(k)}>{text}</button>)}</div>
      <div className="win-body" role="tabpanel">{children}</div>
    </section>
  )
}

/**
 * The marked record, open for changes. While something is not saved yet it stays on that record, whatever the list does,
 * so nothing typed is ever lost or saved to the wrong one.
 */
export function useRecord<D, F extends object>(path: string, current: string | undefined, wanted: boolean, shape: (d: D) => F) {
  const [r, set] = useState<{ id: string; data: D; before: F; now: F } | null>(null)
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const [tick, setTick] = useState(0)
  const dirty = !!r && r.now !== r.before
  const id = dirty ? r.id : current
  const held = useRef({ dirty, shape })
  held.current = { dirty, shape }
  useEffect(() => {
    if (!wanted || !id || held.current.dirty) return
    const stop = new AbortController()
    api<D>(`${path}/${id}`, { signal: stop.signal }).then((data) => { if (held.current.dirty) return; const f = held.current.shape(data); set({ id, data, before: f, now: f }); setError('') }).catch((e) => { if (!stop.signal.aborted) setError(messageOf(e)) })
    return () => stop.abort()
  }, [path, id, wanted, tick])
  const open = r && r.id === id ? r : null
  return {
    id, data: open?.data, now: open?.now, before: open?.before, dirty, busy, error,
    put: useCallback((p: Partial<F> | ((f: F) => Partial<F>)) => set((x) => (x ? { ...x, now: { ...x.now, ...(typeof p === 'function' ? p(x.now) : p) } } : x)), []),
    undo: () => { set((x) => (x ? { ...x, now: x.before } : x)); setError('') }, reload: () => setTick((t) => t + 1),
    save: async (work: (now: F, before: F, id: string) => Promise<unknown>) => {
      if (!r || busy) return false
      setBusy(true); setError('')
      try { await work(r.now, r.before, r.id); held.current.dirty = false; set({ ...r, before: r.now }); setTick((t) => t + 1); return true } catch (e) { setError(messageOf(e)); return false } finally { setBusy(false) }
    },
  }
}

/** Saves a list as a file that Excel opens. A cell that would start a formula is made into plain text. */
export function saveCsv(name: string, heads: string[], rows: (string | number | null | undefined)[][]) {
  const cell = (v: string | number | null | undefined) => { let t = String(v ?? ''); if (/^[=+\-@\t\r]/.test(t) && !/^[+-]?[\d\s().-]+$/.test(t)) t = "'" + t; return /[",\r\n]/.test(t) ? `"${t.replaceAll('"', '""')}"` : t }
  saveFile(name, new Blob(['\ufeff' + [heads, ...rows].map((r) => r.map(cell).join(',')).join('\r\n')], { type: 'text/csv;charset=utf-8' }))
}
export function saveFile(name: string, file: Blob) {
  const url = URL.createObjectURL(file)
  const a = document.createElement('a')
  a.href = url; a.download = name; a.click()
  setTimeout(() => URL.revokeObjectURL(url), 10_000)
}

export function SaveBar({ dirty, busy, error, onSave, onUndo }: { dirty: boolean; busy: boolean; error: string; onSave: () => void; onUndo: () => void }) {
  if (!dirty && !error) return null
  return <div className="save-bar" role="status">{error ? <Notice kind="bad">{error}</Notice> : <span className="strong">Changes are not saved yet.</span>}<span className="grow" /><Btn disabled={busy} onClick={onUndo}>Undo</Btn><Btn look="primary" busy={busy} onClick={onSave}>Save</Btn></div>
}

export const HelpBox = ({ title, onClose, children }: { title: string; onClose: () => void; children: ReactNode }) => <Modal title={title} width={560} onClose={onClose} footer={<Btn look="primary" data-first="" onClick={onClose}>OK</Btn>}><div className="stack tight help-text">{children}</div></Modal>

/** Every row of a Browse tab, or only the flagged ones, for printing. */
export async function allRows<T>(path: string, most = 2000, shape: (d: never) => T[] = (d: { rows: T[] }) => d.rows, from = 0): Promise<T[]> {
  const rows: T[] = []
  await ticksSaved()
  for (let done = 0; done < most; done += 500) {
    const d = await api<{ total: number; rows: T[] }>(path + (path.includes('?') ? '&' : '?') + `skip=${from + done}&take=${Math.min(500, most - done)}`)
    rows.push(...shape(d as never))
    if (from + rows.length >= d.total) break
  }
  return rows
}

/** A printed list, the way the Print button of each window makes one. */
export function ListSheet<T>({ title, sub, cols, rows, foot }: { title: string; sub?: string; cols: [string, (r: T) => ReactNode, boolean?][]; rows: T[]; foot?: ReactNode }) {
  return (
    <div className="sheet-print"><h1>{title}</h1>{sub && <p>{sub}</p>}
      <table><thead><tr>{cols.map(([h, , n]) => <th key={h} className={n ? 'n' : ''}>{h}</th>)}</tr></thead><tbody>{rows.map((r, i) => <tr key={i}>{cols.map(([h, cell, n]) => <td key={h} className={n ? 'n' : ''}>{cell(r)}</td>)}</tr>)}</tbody>{foot && <tfoot>{foot}</tfoot>}</table></div>
  )
}

/** How rows are selected, for the help of each window. */
export const SELECTING = 'The box at the top selects the rows of this page. “Select all” under the list selects every page. Click the box in front of a row to select it too. Click one row, hold Shift and click another to select all between them, or hold Shift and press an arrow key. Ctrl and a click adds one row. A plain click starts again with that row.'

const MOST_ROWS = 500
/** Deletes the selected rows, or puts deleted ones back. Without a selection it is the marked row, if there is one. */
export function DeleteRows<T extends Flagged & { active: boolean }>({ here, gone, path, to, what, name, cells, left, about, onClose, onDone }: {
  here?: T; /** They are deleted now, so they are put back. */ gone: boolean; /** Where the selected rows are, or null when one record is open. */ path: string | null; to: string; what: [string, string]; name: (r: T) => string; cells: (r: T) => [ReactNode, ReactNode]
  /** What would go with them, such as stock in some store. It is asked first, and then has to be agreed to. */ left?: (rows: T[]) => Promise<string[]>; about: (gone: boolean, one: boolean) => string; onClose: () => void; onDone: () => void
}) {
  const { data, error } = useApi<{ total: number; rows: T[] }>(path && path + query({ show: gone ? 'off' : '', ticked: true, take: MOST_ROWS }).replace('?', path.includes('?') ? '&' : '?'))
  const rows = data?.rows.length ? data.rows : here ? [here] : [], waits = !!left && !gone, ids = rows.map((r) => r.id).join()
  const [still, setStill] = useState<string[] | null>(null)
  const [agreed, setAgreed] = useState(false)
  const [failed, setFailed] = useState('')
  const now = useRef({ rows, left })
  now.current = { rows, left }
  useEffect(() => {
    if (!waits || (path && !data)) return
    let here = true
    now.current.left!(now.current.rows).then((s) => { if (here) setStill(s) }).catch((e) => { if (here) setFailed(messageOf(e)) })
    return () => { here = false }
  }, [waits, path, data, ids])
  const say = useToast()
  const verb = gone ? 'Put back' : 'Delete'
  if (path && !data) return <Modal title={verb} width={480} onClose={onClose}>{error ? <Notice kind="bad">{error}</Notice> : <div className="loading" />}</Modal>
  if (!rows.length) return <Modal title={verb} width={440} onClose={onClose} footer={<Btn look="primary" data-first="" onClick={onClose}>OK</Btn>}><p>Nothing is selected.</p></Modal>
  const one = rows.length === 1, title = one ? name(rows[0]) : plural(rows.length, ...what)
  return (
    <FormModal title={`${verb} ${title}?`} action={one ? verb : `${verb} ${title}`} look={gone ? 'primary' : 'danger'} width={520} disabled={waits && (!still || (still.length > 0 && !agreed))} onClose={onClose}
      save={async () => { await api(to, { body: { active: gone, ids: rows.map((r) => r.id) }, timeout: 60000 }); say(`${title} ${gone ? 'put back' : 'deleted'}`); onDone() }}>
      {!one && <ul className="doomed items">{rows.map((r) => { const [a, b] = cells(r); return <li key={r.id}><b>{name(r)}</b><span className="mono">{a}</span><span className="num">{b}</span></li> })}</ul>}
      {data && data.total > rows.length && <Notice kind="warn">These are the first {count(rows.length)} of {count(data.total)}. Do the rest after them.</Notice>}
      {failed && <Notice kind="bad">{failed}</Notice>}
      {waits && !!still?.length && <><Notice kind="warn"><div className="stack tight"><div className="strong">{one ? 'It is' : 'Some are'} still in stock:</div>{still.slice(0, 6).map((s) => <div key={s}>{s}</div>)}{still.length > 6 && <div>and {count(still.length - 6)} more</div>}<div>Deleting takes {one ? 'it' : 'them'} away from every store. The stock becomes 0, and the tags are free for other items.</div></div></Notice>
        <Tick checked={agreed} onChange={setAgreed}>Yes, delete {one ? 'it' : 'them'} in every store, with this stock</Tick></>}
      <p>{about(gone, one)}</p>
    </FormModal>
  )
}
