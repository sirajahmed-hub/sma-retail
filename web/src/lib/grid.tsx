'use client'
import { useCallback, useEffect, useId, useLayoutEffect, useRef, useState, type CSSProperties, type KeyboardEvent as Press, type MouseEvent, type ReactNode } from 'react'
import { ChevronDown, ChevronUp } from 'lucide-react'
import { api, messageOf, query } from './api'
import { count as number } from './format'
import type { How } from './pick'
import { PAGE, Pager } from './ui'

// The sheet every browse window of Retail Plus is made of: thousands of rows, many columns, one row marked.
// Only the rows on the screen are drawn, so a shop with fifty thousand items scrolls as easily as one with fifty.

export type GridCol<T> = { key: string; head: string; /** What stands at the top instead of the name. It is told which rows are on the page. */ top?: (from: number, to: number) => ReactNode; w: number; n?: boolean; mid?: boolean; grow?: boolean; tint?: boolean; sort?: boolean; cell: (r: T) => ReactNode }

export const ROW = 34
const HEAD = 34, SPARE = 8

/** No row is marked. A sheet in pages still has to know which page is open, so this says it: below 0, and different for each page. */
export const unmarked = (page = 0) => -1 - page * PAGE
/** The page a sheet is on, with a row marked or without. */
export const pageOf = (at: number, count: number) => Math.min(Math.floor((at < 0 ? -1 - at : at) / PAGE), Math.max(0, Math.ceil(count / PAGE) - 1))

/** Where the mark goes for a key, or null when the key is not one of ours. Without a mark, the first key goes to the first row in sight. */
export function gridKey(key: string, at: number, count: number, page = 12): number | null {
  if (at < 0) return /^(Arrow(Down|Up)|Page(Down|Up))$/.test(key) ? (count ? Math.min(-1 - at, count - 1) : at) : null
  const to = { ArrowDown: at + 1, ArrowUp: at - 1, PageDown: at + page, PageUp: at - page }[key]
  return to === undefined ? null : Math.min(Math.max(to, 0), Math.max(0, count - 1))
}

type GridProps<T> = {
  label: string; cols: GridCol<T>[]; count: number; row: (i: number) => T | undefined
  at: number; onAt: (i: number, how: How) => void; onOpen?: (r: T, i: number) => void
  sort?: string; desc?: boolean; onSort?: (key: string) => void
  need?: (first: number, last: number) => void; empty: ReactNode; off?: (r: T) => boolean; quiet?: boolean; className?: string
  /** Counts the times the list changed by itself. Someone reading further down is not pulled back to the mark then. */
  fresh?: number
  /** What the rows are called. The sheet then comes in pages. Opening one marks nothing on it. */
  paged?: [string, string]
  /** Several rows can be selected, as in Excel. Without any, the marked row is the selected one. Nothing is marked until someone does it. */
  select?: { n: number; on: (r: T) => boolean; /** Selects the rows of one page. */ page: (from: number, to: number) => void; all: () => void; none: () => void }
}

export function Grid<T>({ label, cols, count, row, at, onAt, onOpen, sort, desc, onSort, need, empty, off, quiet, className = '', fresh = 0, paged, select }: GridProps<T>) {
  const box = useRef<HTMLDivElement>(null)
  const id = useId()
  const [view, setView] = useState({ first: 0, last: 30 })
  // The page is the one the mark is on. The second pane of a split sheet has a page of its own.
  const [own, setOwn] = useState(0)
  const page = !paged ? 0 : quiet ? Math.min(own, Math.max(0, Math.ceil(count / PAGE) - 1)) : pageOf(at, count)
  const base = page * PAGE, end = paged ? Math.min(count, base + PAGE) : count
  const look = useCallback(() => {
    const el = box.current
    if (!el) return
    const first = Math.max(0, Math.floor(el.scrollTop / ROW) - SPARE), last = Math.ceil((el.scrollTop + el.clientHeight) / ROW) + SPARE
    setView((v) => (v.first === first && v.last === last ? v : { first, last }))
  }, [])
  useLayoutEffect(() => {
    look()
    const size = new ResizeObserver(look)
    if (box.current) size.observe(box.current)
    return () => size.disconnect()
  }, [look])
  const first = paged ? base : view.first, last = paged ? end - 1 : Math.min(view.last, count - 1)
  useEffect(() => { if (count > 0) need?.(Math.min(first, count - 1), last) }, [need, first, last, count])
  // The mark stays in sight. A second pane of the same list does not follow it.
  const before = useRef({ at, fresh })
  useEffect(() => {
    const el = box.current, was = before.current
    before.current = { at, fresh }
    if (!el || quiet || at < 0) return
    const top = (at - base) * ROW, room = el.clientHeight - HEAD, old = was.at * ROW
    if (!paged && was.fresh !== fresh && (old + ROW <= el.scrollTop || old >= el.scrollTop + room)) return
    if (top < el.scrollTop) el.scrollTop = top
    else if (top + ROW > el.scrollTop + room) el.scrollTop = top + ROW - room
  }, [at, quiet, count, fresh, base, paged])
  useEffect(() => { if (paged && quiet && box.current) box.current.scrollTop = 0 }, [paged, quiet, base])
  // Another column came to the front. It must be in sight.
  const heads = cols.map((c) => c.key).join()
  useEffect(() => { if (box.current) box.current.scrollLeft = 0 }, [heads])
  const columns: CSSProperties = { gridTemplateColumns: cols.map((c) => (c.grow ? `minmax(${c.w}px, 1fr)` : `${c.w}px`)).join(' ') }
  const wide = cols.reduce((s, c) => s + c.w, 0)
  const many = !!select && select.n > 0
  const keys = (e: Press) => {
    if (select && (e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'a') { e.preventDefault(); select.page(base, end); return }
    if (select && e.key === ' ') { e.preventDefault(); if (count && at >= 0) onAt(at, 'box'); return }
    const to = e.key === 'Home' ? 0 : e.key === 'End' ? count - 1 : gridKey(e.key, at, count, paged ? PAGE : Math.max(1, Math.floor(((box.current?.clientHeight ?? 400) - HEAD) / ROW) - 1))
    if (to !== null) { e.preventDefault(); onAt(to, e.shiftKey ? 'grow' : 'one') } else if (e.key === 'Enter' && onOpen) { const r = row(at); if (r) { e.preventDefault(); onOpen(r, at) } }
  }
  const press = (e: MouseEvent, i: number) => {
    const inBox = !!(e.target as Element).closest('.flag')
    // Shift would mark the text in between, and the box would take the keys away from the sheet.
    if (select && (e.shiftKey || inBox)) { e.preventDefault(); box.current?.focus({ preventScroll: true }) }
    onAt(i, e.button ? 'look' : e.shiftKey ? 'to' : inBox ? 'box' : e.ctrlKey || e.metaKey ? 'add' : 'one')
  }
  const kind = (c: GridCol<T>) => [c.n && 'n', c.mid && 'mid', c.tint && 'tint'].filter(Boolean).join(' ')
  const sheet = (
    <div className={'grid ' + className} ref={box} role="grid" aria-label={label} aria-multiselectable={select ? true : undefined} aria-rowcount={count} aria-activedescendant={at >= 0 ? `${id}-${at}` : undefined} tabIndex={0} onScroll={look} onKeyDown={keys}>
      <div style={{ minWidth: wide }}>
        <div className="grid-head" role="row" style={columns}>{cols.map((c) => (
          <div key={c.key} role="columnheader" aria-sort={sort === c.key ? (desc ? 'descending' : 'ascending') : undefined} className={kind(c)}>
            {onSort && c.sort !== false ? <button type="button" tabIndex={-1} onClick={() => onSort(c.key)}>{c.head}{sort === c.key && (desc ? <ChevronDown size={14} /> : <ChevronUp size={14} />)}</button> : c.top ? c.top(base, end) : c.head}</div>))}</div>
        {count === 0 ? <div className="grid-none">{empty}</div> : <div className="grid-rows" style={{ height: (paged ? Math.min(count, PAGE) : count) * ROW }}>
          {Array.from({ length: Math.max(0, last - first + 1) }, (_, k) => first + k).map((i) => {
            const r = row(i)
            return <div key={i} id={`${id}-${i}`} role="row" aria-rowindex={i + 1} aria-selected={many ? !!r && select.on(r) : i === at} className={'grid-row' + (i % 2 ? ' odd' : '') + (many && i === at ? ' at' : '') + (r && off?.(r) ? ' off' : '')} style={{ ...columns, top: (i - base) * ROW }} onMouseDown={(e) => press(e, i)} onDoubleClick={() => r && onOpen?.(r, i)}>
              {cols.map((c) => <div key={c.key} role="gridcell" className={kind(c)}>{r ? c.cell(r) : ''}</div>)}</div>
          })}</div>}
      </div>
    </div>
  )
  return paged ? <div className="paged">{sheet}<Pager page={page} total={count} what={paged} onPage={(p) => (quiet ? setOwn(p) : onAt(unmarked(p), 'look'))}
    note={many && <span className="picked"><b className="num">{number(select.n)} selected</b>{select.n < count && <button type="button" className="linkish" onClick={select.all}>Select all {number(count)}</button>}<button type="button" className="linkish" onClick={select.none}>Clear</button></span>} /></div> : sheet
}

/** A long list that the server hands out in pages. Rows not here yet are asked for when they come into sight. */
export function useRows<T, D extends { total: number } = { total: number }>(path: string | null, shape: (d: D & { rows: T[] }) => T[] = (d) => d.rows, size = 100, onFresh?: (pages: Map<number, T[]>) => void) {
  const [s, set] = useState<{ path: string; info: D; pages: Map<number, T[]> } | null>(null)
  const [error, setError] = useState('')
  const [loading, setLoading] = useState(path !== null)
  const [tick, setTick] = useState(0)
  const [fresh, setFresh] = useState(0)
  const run = useRef({ n: 0, asked: new Set<number>(), busy: false })
  const seen = useRef([0, 0])
  const how = useRef(shape)
  how.current = shape
  const told = useRef(onFresh)
  told.current = onFresh
  const get = useCallback((page: number, signal?: AbortSignal, auto?: boolean) => api<D & { rows: T[] }>(path + (path!.includes('?') ? '&' : '?') + query({ skip: page * size, take: size }).slice(1), { signal, auto }), [path, size])
  useEffect(() => {
    if (path === null) return
    const n = ++run.current.n, stop = new AbortController()
    run.current.busy = true
    setLoading(true)
    const wait = setTimeout(async () => {
      try {
        const d = await get(0, stop.signal)
        if (n !== run.current.n) return
        run.current.asked = new Set([0])
        set({ path, info: d, pages: new Map([[0, how.current(d)]]) }); setError('')
      } catch (e) { if (!stop.signal.aborted) setError(messageOf(e)) } finally { if (n === run.current.n) { run.current.busy = false; setLoading(false) } }
    }, n === 1 ? 0 : 140)
    return () => { stop.abort(); clearTimeout(wait) }
  }, [path, tick, get])
  const need = useCallback((first: number, last: number) => {
    seen.current = [first, last]
    if (s?.path !== path || path === null) return
    const n = run.current.n
    for (let p = Math.floor(first / size); p <= Math.floor(last / size); p++) {
      if (run.current.asked.has(p)) continue
      run.current.asked.add(p)
      get(p).then((d) => { if (n === run.current.n) set((x) => (x ? { ...x, pages: new Map(x.pages).set(p, how.current(d)) } : x)) }).catch(() => run.current.asked.delete(p))
    }
  }, [s, path, size, get])
  // The pages in sight, fetched again behind what is shown and put in its place all at once. False when the list is busy.
  const refresh = useCallback(() => {
    const r = run.current, n = r.n
    if (path === null || r.busy) return false
    r.busy = true
    const pages = [...new Set([0, Math.floor(seen.current[0] / size), Math.floor(Math.max(0, seen.current[1]) / size)])]
    void Promise.all(pages.map((p) => get(p, undefined, true))).then((d) => {
      if (n !== r.n) return
      const now = new Map(pages.map((p, i) => [p, how.current(d[i])]))
      r.n++; r.asked = new Set(pages); r.busy = false
      told.current?.(now)
      set({ path, info: d[0], pages: now }); setError(''); setFresh((x) => x + 1)
    }).catch(() => { if (n === r.n) r.busy = false })
    return true
  }, [path, size, get])
  // After a reload the pages in sight are gone except the first, and the list itself did not move, so they are asked for here.
  useEffect(() => { need(seen.current[0], Math.min(seen.current[1], (s?.info.total ?? 1) - 1)) }, [need, s?.info])
  const row = useCallback((i: number) => s?.pages.get(Math.floor(i / size))?.[i % size], [s, size])
  return { info: s?.info, total: s?.info.total ?? 0, row, need, loading, error, fresh, refresh, reload: useCallback(() => setTick((t) => t + 1), []) }
}
