import { useEffect, useRef } from 'react'
import { api, useApi } from './api'

// Figures that keep up by themselves. The page asks one small question every few seconds, "has anything changed?",
// and fetches its figures again only when the answer is yes. A page nobody can see asks nothing until it is looked at.

const EVERY = 3000, AFTER_A_FAILURE = 10_000
type Page = { readonly hidden: boolean; addEventListener(e: 'visibilitychange', f: () => void): void; removeEventListener(e: 'visibilitychange', f: () => void): void }

export class Watch {
  /** The last answer. It changes with every sale and every change to the stock, the items or the prices. */
  version?: string
  private heard = new Set<(version: string) => void>()
  private timer?: ReturnType<typeof setTimeout>
  private asking = false
  constructor(private ask: () => Promise<string>, private page: () => Page) {}

  /** Calls back with every answer, also the same one again, so that whoever was busy can act on the next. */
  listen(f: (version: string) => void): () => void {
    this.heard.add(f)
    if (this.heard.size === 1) { this.page().addEventListener('visibilitychange', this.seen); void this.look() }
    return () => {
      this.heard.delete(f)
      if (this.heard.size === 0) { this.page().removeEventListener('visibilitychange', this.seen); clearTimeout(this.timer) }
    }
  }
  private seen = () => { if (!this.page().hidden) void this.look() }
  private async look() {
    if (this.asking) return
    clearTimeout(this.timer)
    this.asking = true
    let wait = EVERY
    try { const v = await this.ask(); this.version = v; for (const f of [...this.heard]) f(v) } catch { wait = AFTER_A_FAILURE }
    this.asking = false
    clearTimeout(this.timer)
    if (this.heard.size > 0) this.timer = setTimeout(() => { if (!this.page().hidden) void this.look() }, wait)
  }
}
const watch = new Watch(async () => (await api<{ version: string }>('/live', { auto: true, timeout: 8000 })).version, () => document)

/** Fetches again, with `again`, whenever something changed. It answers false when it was busy, and is then asked again. */
export function useLive(again: () => boolean, on = true) {
  const held = useRef(again)
  held.current = again
  const known = useRef<string | undefined>(undefined)
  useEffect(() => {
    known.current ??= watch.version
    if (!on) return
    return watch.listen((v) => {
      if (known.current === undefined) known.current = v
      else if (v !== known.current && held.current()) known.current = v
    })
  }, [on])
}

/** Like useApi, for figures that sales change while the page is open. */
export function useLiveApi<T>(path: string | null) {
  const a = useApi<T>(path)
  useLive(a.refresh, path !== null)
  return a
}
