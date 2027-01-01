import { useSyncExternalStore } from 'react'
import { actAsTill, api, ApiError, Offline, query } from '../lib/api'
import { cleanCode, otherWriting, scaleLabel } from '../lib/codes'
import { cleanEpc } from '../lib/epc'
import type { Alarm } from '../lib/alarm'
import { dateIn } from '../lib/format'
import { beep, bulkStarts } from '../lib/sound'
import { cashRounding, price, withoutTax, type PriceResult, type Promo } from '../lib/pricing'
import { madeEpc, madePart, pieceNos, sameMade, type Made } from './made'
import { checkOffline, forget, remember, rename, type Staff } from './pin'
import { getValue, inTx, openLast, openNext, outbox, recentSales, setValue, tidySales, updateOutbox, type EventType, type OutboxRow } from './storage'

export type Store = { id: string; code: string; name: string; address: string; address2?: string; city?: string; state?: string; zip?: string; country?: string; phone: string; fax?: string; taxNumber: string; timeZone: string; currency: string; pricesIncludeTax: boolean; cashRounding: number; receiptFooter: string }
export type Category = { id: string; name: string; colour: string }
export type Person = { id: string; number: number; name: string; firstName?: string; lastName?: string; accountNo?: string; email?: string; company?: string; phone: string; mobile?: string; priceLevel?: number; discountBp?: number; exemptTax1?: boolean; exemptTax2?: boolean }
type CatalogData = {
  store: Store; categories: Category[]; taxRates: { id: string; name: string; rateBp: number; number?: number }[]; suppliers?: { id: string; name: string }[]; clientTypes?: string[]
  products: { id: string; name: string; categoryId: string; taxRateId: string; kind: string; unit: string; soldByWeight: boolean; trackRfid: boolean; trackExpiry: boolean; serialized?: boolean; notes?: string; supplierId?: string | null; subCategory?: string; saleMessage?: string; receiptMessage?: string; photo?: boolean
    variants: { id: string; label: string; sku: string; barcode: string | null; price: number; price2?: number; price3?: number; price4?: number; break2?: number; break3?: number; break4?: number; bin?: string; caseId?: string | null; caseQty?: number; substituteId?: string | null; tagAlongId?: string | null }[] }[]
  bundles: { bundleVariantId: string; componentVariantId: string; qty: number }[]; promotions: Promo[]; customers: Person[]
  settings: { business: string; oversell: string; card: boolean; wallet: boolean; cheque?: boolean; account: boolean; pointValue: number; scaleLabels?: boolean; scalePrice?: string }
}
/** "only" lists the items this part is about. Without it, this is the whole stock. */
type StockData = { only?: string[] | null; made?: Made[]; levels: { v: string; q: number }[]; tags: { e: string; v: string; s?: string | null; made?: boolean }[]; expired: string[] }
export type Shift = { id: string; openedAt: string; openingCash: number; openedBy: string }
type Data = { catalogVersion: number; stockVersion: number; serverTime: string; till: { id: string; number: number; name: string; lastReceiptSeq: number }; shift: Shift | null; catalog: CatalogData | null; stock: StockData | null; reader?: TillReader }
/** How many readers this till has, what is wrong when none of them works, and which tills of the store have one when this one has none. */
export type TillReader = { here: number; problem: string | null; at: string[] }

/** Why this till reads no tags, in words for the cashier. Null when its reader works, or when that is not known. */
export function readerTrouble(reader: TillReader | null, till: string): string | null {
  if (!reader) return null
  if (reader.here > 0) return reader.problem && `The reader of this till does not work now. ${reader.problem}`
  if (!reader.at.length) return 'This till has no reader. An admin adds one in the office: Admin, RFID readers.'
  return `${till} has no reader. The reader is set to ${reader.at.join(' and ')}. To use it here, an admin opens the office: Admin, RFID readers, presses the reader and chooses ${till}.`
}

/** One thing that can be sold. taxBp is null when no tax rate is set, and then it cannot be sold. */
export type Good = { id: string; productId: string; name: string; label: string; sku: string; barcode: string | null; price: number; categoryId: string; colour: string; dept: string; supplier: string; taxBp: number | null; taxNumber: number; levels: number[]; breaks: number[]; unit: string; byWeight: boolean; rfid: boolean; serialized: boolean; service: boolean; notes: string; bin: string; message: string; receiptMessage: string; photo: boolean; caseId: string | null; caseQty: number; substituteId: string | null; tagAlongId: string | null; parts: { id: string; qty: number }[] }
/** One single piece in stock. */
export type Piece = { epc: string; serial: string; good: Good }
export type Approval = { permission: string; token?: string; userId?: string }
export type Line = { id: string; variantId: string; qty: number; unitPrice: number; discountBp: number; discountAmount: number; epcs: string[]; at: number; labelTotal?: number
  /** The price was typed, so nothing changes it by itself. */ typed?: boolean
  /** Price level 1 to 4 chosen by hand. Without it the best of the customer's level and the quantity counts. */ level?: number
  /** No tax on this line, whoever buys it. */ noTax?: boolean
  /** The customer order it fills. */ orderId?: string }
export type Cart = { lines: Line[]; customer: Person | null; coupon: string; cartDiscountBp: number; cartDiscountAmount: number; approvals: Approval[]; heldAt?: string; note?: string
  /** The customer's usual discount, as far as it was put here by itself. */ usualBp?: number
  /** The whole sale is free of these taxes: 1, 2 or both. */ noTax?: number[]
  billTo?: string; shipTo?: string; saleNote?: string }
export type Payment = { method: string; amount: number; reference?: string; card?: string }
export type Sold = {
  id: string; receiptNo: string; kind: string; soldAt: string; cashier: string; customer: string | null; gross: number; discount: number; tax: number; total: number; rounding: number
  lines: { id: string; description: string; qty: number; unitPrice: number; discount: number; discountName: string; taxBp: number; tax: number; total: number; returned?: number; epcs?: string; serials?: string; variantId?: string; guessed?: string[]; message?: string }[]
  billTo?: string; shipTo?: string; note?: string
  payments: Payment[]; voided?: boolean; shiftId?: string; tillId?: string; till?: string; change?: number; tendered?: number
}
export type FeedItem = { key: number; epc: string; text: string; state: 'added' | 'refused' | 'unknown' | 'seen'; at: number; why?: string }
/** What the reader read a moment ago and the till did not add, in one sentence for the cashier. Null when there is nothing to tell. */
export function notAdded(feed: FeedItem[], inCart: Set<string>, now: number): string | null {
  const left = feed.filter((f) => f.why && !inCart.has(f.epc) && now - f.at < 60_000)
  if (!left.length) return null
  const most = left.map((f) => f.why!).reduce((a, b, _, all) => (all.filter((w) => w === b).length > all.filter((w) => w === a).length ? b : a))
  return `${left.length === 1 ? '1 tag was' : `${left.length} tags were`} not added. ${most}`
}

/** A till in the list to choose from. Ready means this browser may open it. */
export type TillChoice = { id: string; name: string; storeId: string; store: string; ready: boolean; shiftOpen: boolean }

export type State = {
  tills: TillChoice[]
  phase: 'starting' | 'duplicate' | 'enrol' | 'ready'; online: boolean; till: Data['till'] | null; catalog: CatalogData | null; goods: Good[]
  stock: Map<string, number>; expired: Set<string>; user: (Staff & { offline: boolean }) | null; shift: Shift | null
  cart: Cart; held: Cart[]; waiting: number; refused: OutboxRow[]; feed: FeedItem[]; autoTags: boolean; readerLive: boolean; reader: TillReader | null; lastGood: string | null
  /** Items that went past a door reader of this store without being paid, the newest first. */
  alarms: Alarm[]
}

const emptyCart = (): Cart => ({ lines: [], customer: null, coupon: '', cartDiscountBp: 0, cartDiscountAmount: 0, approvals: [] })
const uuid = () => crypto.randomUUID()

/** Everything the Client Entry window shows. */
export type ClientDetails = Person & { firstName: string; lastName: string; title: string; address1: string; address2: string; city: string; state: string; zip: string; country: string; ext: string; fax: string; email: string; website: string; clientType: string; birthday: string | null; points: number; shipTo: string; accountNo: string; lastPurchase: string | null }
/** Name and address, a line each, as they go on an invoice. The server writes the same on the sale. */
export function addressOf(p: Partial<ClientDetails>) {
  const row = (gap: string, ...parts: (string | undefined)[]) => parts.filter(Boolean).join(gap)
  return [p.name, p.company === p.name ? '' : p.company, p.address1, p.address2, row(' ', row(', ', p.city, p.state), p.zip), p.country].filter(Boolean).join('\n')
}

/** How long a reader may lose sight of a piece that was put aside before it counts as newly placed. A D2184B was seen to lose a weak tag for over 15 seconds. */
const ASIDE = 30_000

export class Till {
  state: State = {
    tills: [],
    phase: 'starting', online: false, till: null, catalog: null, goods: [], stock: new Map(), expired: new Set(), user: null, shift: null,
    cart: emptyCart(), held: [], waiting: 0, refused: [], feed: [], autoTags: true, readerLive: false, reader: null, lastGood: null, alarms: [],
  }
  private listeners = new Set<() => void>()
  private byId = new Map<string, Good>()
  private byCode = new Map<string, Good>()
  private tags = new Map<string, { v: string; serial: string }>()
  private real = new Set<string>()
  private made = new Map<string, Made>()
  private madeByNo = new Map<number, Made>()
  private raw: StockData | null = null
  private versions = { catalog: 0, stock: 0 }
  private unsent = new Map<string, number>()
  private soldTags = new Set<string>()
  private clockOffset = 0
  private seq = 0
  private here = '' // the id of the till this page is
  private flushing: Promise<void> | null = null
  private reads: EventSource | null = null
  private lastRead = '' // the last tag heard since this person signed in
  private pending: string[] = []
  private pendingTimer: ReturnType<typeof setTimeout> | null = null
  private feedKey = 0
  /** Pieces the cashier took out of the cart or took back, and when the reader last told about them. */
  private aside = new Map<string, number>()

  subscribe = (f: () => void) => { this.listeners.add(f); return () => { this.listeners.delete(f) } }
  snapshot = () => this.state
  private set(p: Partial<State>) { this.state = { ...this.state, ...p }; this.listeners.forEach((f) => f()) }

  /** The server's time, even when this computer's clock is wrong. */
  now = () => new Date(Date.now() + this.clockOffset)
  good = (id: string) => this.byId.get(id)
  get today() { return dateIn(this.state.catalog!.store.timeZone, this.now()) }

  // ---------- starting and syncing ----------

  async start() {
    // Two tabs sharing one drawer and one run of receipt numbers would clash.
    if (navigator.locks) {
      const mine = await new Promise<boolean>((ok) => { void navigator.locks.request('sma-till', { ifAvailable: true }, (l) => { ok(!!l); return l ? new Promise(() => {}) : undefined }) })
      if (!mine) { this.set({ phase: 'duplicate' }); return }
    }
    void navigator.storage?.persist?.()
    const last = await openLast()
    const [till, catalog, stock, shift, cart, held, seq, offset, tills] = await Promise.all([
      getValue<Data['till']>('till'), getValue<CatalogData>('catalog'), getValue<StockData>('stock'), getValue<Shift>('shift'),
      getValue<Cart>('cart'), getValue<Cart[]>('held'), getValue<number>('seq'), getValue<number>('clock-offset'), getValue<TillChoice[]>('tills')])
    this.become(last ?? till?.id ?? '')
    this.seq = seq ?? 0
    this.clockOffset = offset ?? 0
    if (catalog) this.useCatalog(catalog)
    if (stock) this.useStock(stock)
    this.set({ till: till ?? null, shift: shift ?? null, cart: cart ?? emptyCart(), held: held ?? [], tills: tills ?? [] })
    await this.countOutbox()
    await this.refresh()
    if (this.state.online) await this.loadTills()
    if (this.state.phase === 'starting') this.set({ phase: this.state.till && this.state.catalog ? 'ready' : 'enrol' })
    void tidySales(new Date(Date.now() - 7 * 864e5).toISOString())
  }

  private become(id: string) { this.here = id; actAsTill(id) }

  private useCatalog(c: CatalogData) {
    const tax = new Map(c.taxRates.map((t) => [t.id, t]))
    const supplier = new Map((c.suppliers ?? []).map((x) => [x.id, x.name]))
    const dept = new Map(c.categories.map((x) => [x.id, x]))
    const parts = new Map<string, { id: string; qty: number }[]>()
    for (const b of c.bundles) parts.set(b.bundleVariantId, [...(parts.get(b.bundleVariantId) ?? []), { id: b.componentVariantId, qty: b.qty }])
    const goods = c.products.flatMap((p) => p.variants.map((v): Good => ({
      id: v.id, productId: p.id, name: p.name, label: v.label, sku: v.sku, barcode: v.barcode, price: v.price, categoryId: p.categoryId, colour: dept.get(p.categoryId)?.colour ?? '#3f6f8f', dept: dept.get(p.categoryId)?.name ?? '',
      supplier: supplier.get(p.supplierId ?? '') ?? '', levels: [v.price, v.price2 ?? 0, v.price3 ?? 0, v.price4 ?? 0], breaks: [0, v.break2 ?? 0, v.break3 ?? 0, v.break4 ?? 0],
      message: p.saleMessage ?? '', receiptMessage: p.receiptMessage ?? '', photo: !!p.photo, caseId: v.caseId ?? null, caseQty: v.caseQty ?? 0, substituteId: v.substituteId ?? null, tagAlongId: v.tagAlongId ?? null,
      taxBp: tax.get(p.taxRateId)?.rateBp ?? null, taxNumber: tax.get(p.taxRateId)?.number ?? 1, unit: p.unit, byWeight: p.soldByWeight, rfid: p.trackRfid, serialized: !!p.serialized, service: p.kind === 'service', notes: p.notes ?? '', bin: v.bin ?? '', parts: parts.get(v.id) ?? [{ id: v.id, qty: 1000 }],
    })))
    this.byId = new Map(goods.map((g) => [g.id, g]))
    this.byCode = new Map(goods.flatMap((g) => [[g.sku.toUpperCase(), g] as const, ...(g.barcode ? [[g.barcode.toUpperCase(), g] as const] : [])]))
    this.set({ catalog: c, goods })
  }

  /** A part of the stock replaces what this till knew about those items, and the rest stays. */
  private useStock(part: StockData) {
    let s = part
    if (part.only && this.raw) {
      const now = new Set(part.only), old = this.raw
      s = { only: null, levels: [...old.levels.filter((l) => !now.has(l.v)), ...part.levels], tags: [...old.tags.filter((t) => !now.has(t.v)), ...part.tags], made: [...(old.made ?? []).filter((m) => !now.has(m.v)), ...(part.made ?? [])], expired: part.expired }
    }
    this.raw = s
    this.made = new Map((s.made ?? []).map((m) => [m.v, m]))
    this.madeByNo = new Map((s.made ?? []).map((m) => [m.no, m]))
    this.tags = new Map(s.tags.map((t) => [t.e, { v: t.v, serial: t.s ?? '' }]))
    this.real = new Set(s.tags.filter((t) => !t.made).map((t) => t.v))
    this.set({ stock: new Map(s.levels.map((l) => [l.v, l.q])), expired: new Set(s.expired) })
  }

  private async countOutbox() {
    const rows = await outbox()
    const waiting = rows.filter((r) => r.state === 'waiting')
    this.unsent = new Map()
    this.soldTags = new Set()
    for (const r of waiting) if (r.type === 'sale') this.countSold(r.data.lines as { variantId: string; qty: number; epcs?: string[] }[])
    this.set({ waiting: waiting.length, refused: rows.filter((r) => r.state === 'refused') })
    return rows
  }
  private countSold(lines: { variantId: string; qty: number; epcs?: string[] }[]) {
    for (const l of lines) {
      for (const p of this.byId.get(l.variantId)?.parts ?? []) this.unsent.set(p.id, (this.unsent.get(p.id) ?? 0) + Math.round((p.qty * l.qty) / 1000))
      l.epcs?.forEach((e) => this.soldTags.add(e))
    }
  }

  /** Gets new prices and stock, only when something has changed. Returns false without a connection. */
  async refresh(): Promise<boolean> {
    try {
      const d = await api<Data>('/till/data' + query({ catalog: this.versions.catalog || null, stock: this.versions.stock || null }), { timeout: 12000 })
      if (this.here && d.till.id !== this.here) return false
      if (!this.here) this.become(d.till.id)
      this.clockOffset = new Date(d.serverTime).getTime() - Date.now()
      if (Math.abs(this.clockOffset) < 5000) this.clockOffset = 0
      this.seq = Math.max(this.seq, d.till.lastReceiptSeq)
      if (d.catalog) this.useCatalog(d.catalog)
      if (d.stock) this.useStock(d.stock)
      this.versions = { catalog: d.catalogVersion, stock: d.stockVersion }
      const rows = await this.countOutbox()
      // The server's shift is the truth, unless this till opened or closed one that has not been sent yet.
      const unsentShift = rows.some((r) => r.state === 'waiting' && r.type.startsWith('shift'))
      const shift = unsentShift ? this.state.shift : d.shift
      await inTx(['kv'], 'readwrite', ({ kv }) => {
        kv.put(d.till, 'till'); kv.put(this.seq, 'seq'); kv.put(this.clockOffset, 'clock-offset'); kv.put(shift, 'shift')
        if (d.catalog) kv.put(d.catalog, 'catalog')
        if (d.stock) kv.put(this.raw, 'stock')
      })
      this.set({ online: true, till: d.till, shift, phase: 'ready', reader: d.reader ?? null })
      return true
    } catch (e) {
      if (e instanceof ApiError && e.code === 'till.unknown') this.set({ phase: 'enrol', online: true, user: null })
      else if (e instanceof Offline) this.set({ online: false })
      return false
    }
  }

  /** Sends what is waiting, oldest first. Safe to call at any time: each record is accepted only once. */
  flush(): Promise<void> {
    this.flushing ??= this.doFlush().finally(() => { this.flushing = null })
    return this.flushing
  }
  private async doFlush() {
    for (;;) {
      const batch = (await outbox()).filter((r) => r.state === 'waiting').slice(0, 20)
      if (batch.length === 0) return
      let results: { id: string; status: string; message?: string }[]
      try {
        results = (await api<{ results: typeof results }>('/till/sync', { body: { events: batch.map((r) => ({ type: r.type, data: r.data })) }, timeout: 45000 })).results
      } catch (e) {
        if (e instanceof Offline) this.set({ online: false })
        if (e instanceof ApiError && e.code === 'till.unknown') this.set({ phase: 'enrol' })
        return
      }
      const answer = new Map(results.map((r) => [r.id, r]))
      const done = batch.filter((r) => answer.get(r.id)?.status === 'done')
      const refused = batch.filter((r) => answer.get(r.id)?.status === 'refused').map((r): OutboxRow => ({ ...r, state: 'refused', message: answer.get(r.id)!.message }))
      if (done.length + refused.length === 0) return
      await updateOutbox(done.map((r) => r.n!), refused)
      await this.refresh()
    }
  }

  /** Called every few seconds. */
  async beat() {
    if (this.state.phase !== 'ready') return
    if (await this.refresh()) {
      if (!this.state.user && await getValue('left')) await this.leave()
      await this.flush()
    }
    this.listen()
  }

  private async record(type: EventType, data: Record<string, unknown> & { id: string }, more?: (s: { kv: IDBObjectStore; sales: IDBObjectStore }) => void) {
    const row: OutboxRow = { id: data.id, type, data, state: 'waiting', at: this.now().toISOString() }
    await inTx(['outbox', 'kv', 'sales'], 'readwrite', (s) => { s.outbox.add(row); more?.(s) })
    await this.countOutbox()
    void this.flush()
  }

  async dismissRefused(n: number) { await updateOutbox([n]); await this.countOutbox() }

  // ---------- people ----------

  /** Every till, and which of them this browser may open. Without a connection the last list stays. */
  async loadTills() {
    try {
      const tills = await api<TillChoice[]>('/till/choices', { anyTill: true })
      this.set({ tills })
      await setValue('tills', tills)
    } catch (e) { if (e instanceof ApiError) this.set({ tills: [] }) }
  }

  /** Nothing may be left unsent on a working till when this browser goes to another one. */
  private async allSent() {
    if (this.state.phase !== 'ready' || this.state.waiting === 0) return
    await this.flush()
    if (this.state.waiting > 0) throw new Error(`Some sales on ${this.state.till?.name} have not reached the server yet. Wait until they are sent, then change till.`)
  }

  /** Goes to another till this browser may open. True means the page must start again, so nothing in memory goes along. */
  async choose(id: string): Promise<boolean> {
    if (id === this.here && this.state.phase === 'ready') return false
    if (!this.state.online) throw new Error('Opening another till needs a connection to the server.')
    await this.allSent()
    await openNext(id)
    return true
  }

  /** Uses a set-up code, for the till that was chosen if there was one: the code of another till is refused. True means it was for another till than this one, and the page must start again. */
  async enrol(code: string, tillId?: string): Promise<boolean> {
    await this.allSent()
    const t = await api<{ id: string }>('/till/enrol', { body: { code, tillId } })
    if (this.here && this.here !== t.id) { await openNext(t.id); return true }
    this.become(t.id)
    this.versions = { catalog: 0, stock: 0 }
    await this.refresh()
    await this.loadTills()
    return false
  }

  async signIn(staffCode: string, pin: string) {
    await this.leaving // a log-out still on its way must not end this new sign-in
    try {
      const u = await api<Staff & { offlineHours: number }>('/till/signin', { body: { staffCode, pin } })
      await remember({ id: u.id, fullName: u.fullName, staffCode: u.staffCode, perms: u.perms }, pin, u.offlineHours)
      await setValue('left', false)
      this.set({ user: { ...u, offline: false }, online: true })
      void this.beat()
    } catch (e) {
      if (!(e instanceof Offline)) {
        // The server said no, so this person must not get in by unplugging the network.
        if (e instanceof ApiError && (e.code === 'auth.failed' || e.code === 'auth.denied' || e.code === 'store.off')) await forget(staffCode)
        throw e
      }
      this.set({ online: false })
      this.set({ user: { ...(await checkOffline(staffCode, pin, this.now().getTime())), offline: true } })
    }
  }

  /** Carries on after the page was loaded again, unless that person had already logged out. */
  async resume(u: Staff) {
    if (await getValue('left')) { await this.leave(); return }
    this.set({ user: { ...u, offline: false } }); this.listen()
  }

  /** Logs the person out. The sale on the screen stays for whoever signs in next. */
  lock() {
    this.reads?.close(); this.reads = null; this.lastRead = ''
    this.set({ user: null, readerLive: false })
    this.leaving = setValue('left', true).then(() => this.leave())
  }
  private leaving: Promise<void> = Promise.resolve()
  /** Tells the server. Without a connection it is told later, so nobody gets back in without a PIN. */
  private async leave() {
    try { await api('/auth/signout', { method: 'POST', timeout: 5000 }); await setValue('left', false) } catch { /* beat() tries again */ }
  }

  async saveProfile(p: { fullName: string; phone: string }) {
    const saved = await api<{ fullName: string; phone: string }>('/auth/profile', { method: 'PUT', body: p })
    const u = this.state.user
    if (u) { this.set({ user: { ...u, fullName: saved.fullName } }); await rename(u.staffCode, saved.fullName) }
  }
  /** The new PIN also becomes the one that works here without a connection. */
  async changePin(current: string, next: string) {
    const u = this.state.user!
    const r = await api<{ offlineHours: number }>('/till/pin', { body: { current, next } })
    await remember({ id: u.id, fullName: u.fullName, staffCode: u.staffCode, perms: u.perms }, next, r.offlineHours)
  }

  can(perm: string) { return !!this.state.user?.perms.includes(perm) || this.state.cart.approvals.some((a) => a.permission === perm) }

  /** A supervisor's yes for one action. Without a connection it is kept on the sale and reviewed later. */
  async approve(staffCode: string, pin: string, permission: string): Promise<Approval> {
    try {
      const a = await api<{ token: string; userId: string }>('/till/approve', { body: { staffCode, pin, permission } })
      return { permission, token: a.token, userId: a.userId }
    } catch (e) {
      if (!(e instanceof Offline)) throw e
      const s = await checkOffline(staffCode, pin, this.now().getTime())
      if (!s.perms.includes(permission)) throw new Error(`${s.fullName} is not allowed to approve this.`)
      return { permission, userId: s.id }
    }
  }
  addApproval(a: Approval) { this.setCart({ ...this.state.cart, approvals: [...this.state.cart.approvals, a] }) }

  // ---------- shift ----------

  async openShift(openingCash: number) {
    const shift: Shift = { id: uuid(), openedAt: this.now().toISOString(), openingCash, openedBy: this.state.user!.id }
    await this.record('shift.open', { id: shift.id, userId: shift.openedBy, at: shift.openedAt, openingCash }, ({ kv }) => kv.put(shift, 'shift'))
    this.set({ shift })
  }
  async closeShift(countedCash: number, note: string) {
    const s = this.state.shift!
    await this.record('shift.close', { id: s.id, userId: this.state.user!.id, at: this.now().toISOString(), countedCash, note }, ({ kv }) => kv.put(null, 'shift'))
    this.set({ shift: null })
    return s.id
  }
  moveCash(amount: number, reason: string, approvals: Approval[]) {
    return this.record('cash', { id: uuid(), shiftId: this.state.shift!.id, userId: this.state.user!.id, at: this.now().toISOString(), amount, reason, approvals })
  }

  // ---------- the cart ----------

  private setCart(next: Cart) { const cart = this.reprice(next); this.set({ cart }); void setValue('cart', cart) }
  edit(p: Partial<Cart>) { this.setCart({ ...this.state.cart, ...p }) }

  find(raw: string) { const code = cleanCode(raw); return this.byCode.get(code) ?? this.byCode.get(otherWriting(code)) }

  /** A label from the scale: what it is, its price, and the weight that price stands for. Text means it is one, but it cannot be sold. */
  scale(raw: string): { good: Good; qty: number; total: number } | string | null {
    const s = this.state.catalog?.settings, label = s?.scaleLabels ? scaleLabel(cleanCode(raw)) : null
    if (!label) return null
    const good = this.byCode.get(label.code)
    if (!good) return `No item has the SKU ${label.code}, which is on this scale label.`
    if (!good.byWeight || good.price <= 0) return `${good.name} is not sold by weight, so a scale label cannot be used for it.`
    const total = s!.scalePrice === '9999' ? label.price * 100 : label.price
    return total > 0 ? { good, total, qty: Math.max(1, Math.round((total * 1000) / good.price)) } : 'There is no price on this scale label.'
  }

  /** The single pieces that can still be sold: of one item, with one serial number, or whose EPC or serial number has this text in it. */
  pieces({ good, serial, part }: { good?: Good; serial?: string; part?: string }, most = 200): Piece[] {
    const inCart = new Set(this.state.cart.lines.flatMap((l) => l.epcs)), found: Piece[] = []
    const want = serial ? cleanCode(serial) : '', epcPart = part?.replace(/[\s:-]/g, '').toUpperCase() ?? '', serialPart = part?.trim().toUpperCase() ?? ''
    for (const [epc, t] of this.tags) {
      if ((good && t.v !== good.id) || (want && t.serial !== want) || (serialPart && !(epcPart && epc.includes(epcPart)) && !t.serial.includes(serialPart)) || inCart.has(epc) || this.soldTags.has(epc)) continue
      const g = this.byId.get(t.v)
      if (g) found.push({ epc, serial: t.serial, good: g })
      if (found.length >= most) return found
    }
    // The EPCs made here are kept as "pieces 1 to 250" and written out only when someone looks for them. They have no serial number.
    if (want || (serialPart && !madePart(epcPart))) return found
    for (const m of good ? [this.made.get(good.id)].filter((x): x is Made => !!x) : this.made.values()) {
      const g = this.byId.get(m.v)
      if (!g) continue
      for (const n of pieceNos(m)) {
        const epc = madeEpc(m.no, n)
        if ((epcPart && !epc.includes(epcPart)) || inCart.has(epc) || this.soldTags.has(epc)) continue
        found.push({ epc, serial: '', good: g })
        if (found.length >= most) return found
      }
    }
    return found
  }
  /** The EPCs the server puts on a sale when no tag is read: the next ones in line. */
  nextEpcs(g: Good, many: number): string[] {
    const m = this.made.get(g.id), found: string[] = []
    if (!m || many <= 0) return found
    const inCart = new Set(this.state.cart.lines.flatMap((l) => l.epcs))
    for (const n of pieceNos(m)) {
      const epc = madeEpc(m.no, n)
      if (inCart.has(epc) || this.soldTags.has(epc)) continue
      found.push(epc)
      if (found.length >= many) break
    }
    return found
  }
  /** The item an EPC belongs to, as far as this till knows. */
  private itemOf(epc: string): string | null { return this.tags.get(epc)?.v ?? sameMade(epc, this.madeByNo)?.v ?? null }
  /** Whether pieces of this item carry real tags. An EPC that was only made in the office cannot be read yet. */
  tagged(g: Good) { return g.rfid && this.real.has(g.id) }
  serialOf(epc: string) { return this.tags.get(epc)?.serial ?? '' }
  get nextReceipt() { const { catalog: c, till: t } = this.state; return c && t ? `${c.store.code}-${t.number}-${String(this.seq + 1).padStart(6, '0')}` : '' }

  /** How many can still be sold: the last known stock, less what is in this cart and what is not sent yet. */
  available(g: Good): number {
    const inCart = new Map<string, number>()
    for (const l of this.state.cart.lines) for (const p of this.byId.get(l.variantId)?.parts ?? []) inCart.set(p.id, (inCart.get(p.id) ?? 0) + Math.round((p.qty * l.qty) / 1000))
    // A service has no shelf to run out.
    const left = (id: string) => (this.state.stock.get(id) ?? 0) - (this.unsent.get(id) ?? 0) - (inCart.get(id) ?? 0)
    return Math.min(...g.parts.map((p) => {
      const one = this.byId.get(p.id)
      if (one?.service) return Infinity
      // An unopened case is opened when the shelf is empty.
      const box = one?.caseId ? this.byId.get(one.caseId) : undefined
      return Math.floor(((left(p.id) + (box?.caseQty ? Math.max(0, Math.floor(left(box.id) / 1000)) * box.caseQty : 0)) * 1000) / p.qty)
    }))
  }

  // ---------- price levels, tax and the customer ----------

  /** The tax on a line of this cart: none when the customer or the cashier says so. */
  taxBp(l: Line, cart = this.state.cart) { const g = this.byId.get(l.variantId); return g?.taxBp && (l.noTax || cart.noTax?.includes(g.taxNumber)) ? 0 : g?.taxBp ?? 0 }

  /** The price level that counts: the one chosen by hand, or the best of the customer's level and what the quantity earns. */
  levelOf(g: Good, l: Pick<Line, 'qty' | 'level'>, cart = this.state.cart): number {
    if (l.level && (l.level === 1 || g.levels[l.level - 1] > 0)) return l.level
    const mine = cart.customer?.priceLevel ?? 1
    let best = mine > 1 && g.levels[mine - 1] > 0 ? mine : 1
    for (const n of [2, 3, 4]) if (g.breaks[n - 1] > 0 && l.qty >= g.breaks[n - 1] && g.levels[n - 1] > 0 && g.levels[n - 1] < g.levels[best - 1]) best = n
    return best
  }
  /** What one costs by itself on this cart: its level's price, with the tax taken out when none is charged. */
  priceOf(g: Good, l: Pick<Line, 'qty' | 'level' | 'noTax'>, cart = this.state.cart): number {
    const listed = g.levels[this.levelOf(g, l, cart) - 1]
    return g.taxBp && (l.noTax || cart.noTax?.includes(g.taxNumber)) && this.state.catalog!.store.pricesIncludeTax ? withoutTax(listed, g.taxBp) : listed
  }
  private priceLine(l: Line, cart: Cart): Line {
    const g = this.byId.get(l.variantId)
    if (!g || l.typed) return l
    const unitPrice = this.priceOf(g, l, cart)
    // The price on a scale label was worked out from the regular price.
    return unitPrice === l.unitPrice ? l : { ...l, unitPrice, labelTotal: undefined }
  }
  private reprice(cart: Cart): Cart { return this.state.catalog ? { ...cart, lines: cart.lines.map((l) => this.priceLine(l, cart)) } : cart }

  /** Puts a customer on the sale, with their price level, usual discount and tax exemptions. Null is a cash sale. */
  setCustomer(c: Person | null, more?: { billTo?: string; shipTo?: string }) {
    const { cart } = this.state
    const byHand = cart.cartDiscountAmount > 0 || cart.cartDiscountBp !== (cart.usualBp ?? 0)
    const usualBp = byHand ? 0 : c?.discountBp ?? 0
    this.setCart({ ...cart, customer: c, usualBp, cartDiscountBp: byHand ? cart.cartDiscountBp : usualBp, noTax: [...(c?.exemptTax1 ? [1] : []), ...(c?.exemptTax2 ? [2] : [])], billTo: more?.billTo, shipTo: more?.shipTo })
    if (c && !more && this.state.online && !this.state.user?.offline) void this.loadAddress(c.id)
  }
  private async loadAddress(id: string) {
    try {
      const { client } = await api<{ client: ClientDetails }>('/till/customers/' + id)
      if (this.state.cart.customer?.id === id) this.edit({ billTo: addressOf(client), shipTo: this.state.cart.shipTo || client.shipTo })
    } catch { /* the name alone will do */ }
  }

  /** Why this cannot simply be sold, or null. "stock" and "expired" can be approved; "tax" cannot. */
  problem(g: Good, qty: number): { kind: 'tax' | 'stock' | 'expired'; text: string } | null {
    if (g.taxBp === null) return { kind: 'tax', text: `No tax rate is set for ${g.name}, so it cannot be sold. Ask a manager to set one.` }
    if (this.can('oversell')) return null
    if (g.parts.some((p) => this.state.expired.has(p.id))) return { kind: 'expired', text: `All the stock of ${g.name} is past its expiry date.` }
    if (this.state.catalog?.settings.oversell !== 'allow' && this.available(g) < qty) return { kind: 'stock', text: `There is not enough ${g.name} in stock.` }
    return null
  }

  add(g: Good, qty = 1000, epcs: string[] = [], labelTotal?: number, more: Partial<Line> = {}) {
    const { cart } = this.state
    const same = cart.lines.find((l) => l.variantId === g.id && !l.discountBp && !l.discountAmount && !l.typed && !l.level && !l.noTax && !l.orderId && !g.byWeight && !more.orderId)
    const at = Date.now()
    if (same) {
      const all = [...same.epcs, ...epcs]
      // The item may have been scanned by barcode first and its tag read a moment later.
      const spare = Math.max(0, same.qty / 1000 - same.epcs.length)
      const extra = epcs.length ? Math.max(0, epcs.length - spare) * 1000 : qty
      this.setCart({ ...cart, lines: cart.lines.map((l) => (l === same ? { ...l, qty: l.qty + extra, epcs: all, at } : l)) })
    } else this.setCart({ ...cart, lines: [...cart.lines, { id: uuid(), variantId: g.id, qty, unitPrice: g.price, discountBp: 0, discountAmount: 0, epcs, at, labelTotal, ...more }] })
    this.set({ lastGood: g.id })
  }

  change(id: string, p: Partial<Line>) {
    const l = this.state.cart.lines.find((l) => l.id === id)
    if (!l) return
    const next = { ...l, ...p }
    // The price on a scale label goes with the weight and the price it was printed for.
    if (next.qty !== l.qty || next.unitPrice !== l.unitPrice) next.labelTotal = undefined
    if (p.qty !== undefined && p.qty < l.qty) {
      const keep = Math.max(0, Math.floor(p.qty / 1000))
      if (l.epcs.length > keep) { void this.release(l.epcs.slice(keep)); next.epcs = l.epcs.slice(0, keep) }
    }
    this.setCart({ ...this.state.cart, lines: next.qty <= 0 ? this.state.cart.lines.filter((x) => x.id !== id) : this.state.cart.lines.map((x) => (x.id === id ? next : x)) })
  }
  remove(id: string) { this.change(id, { qty: 0 }) }
  /** Takes exactly this piece off a line, so there is one less to pay for. */
  dropPiece(id: string, epc: string) {
    const l = this.state.cart.lines.find((l) => l.id === id)
    if (!l?.epcs.includes(epc)) return
    void this.release([epc])
    const next = { ...l, epcs: l.epcs.filter((e) => e !== epc), qty: l.qty - 1000, labelTotal: undefined }
    this.setCart({ ...this.state.cart, lines: this.state.cart.lines.flatMap((x) => (x.id !== id ? [x] : next.qty > 0 ? [next] : [])) })
  }

  clear() { void this.release(this.state.cart.lines.flatMap((l) => l.epcs)); this.setCart(emptyCart()) }

  hold(note: string) {
    const held = [...this.state.held, { ...this.state.cart, heldAt: this.now().toISOString(), note }]
    this.set({ held }); void setValue('held', held)
    this.setCart(emptyCart())
  }
  async recall(i: number) {
    if (this.state.cart.lines.length) return
    const cart = this.state.held[i]
    const held = this.state.held.filter((_, n) => n !== i)
    this.set({ held }); void setValue('held', held)
    const epcs = cart.lines.flatMap((l) => l.epcs)
    // An approval is for one moment, not for later, and a tag may have been sold elsewhere meanwhile.
    this.setCart({ ...cart, approvals: [], heldAt: undefined, lines: cart.lines.map((l) => ({ ...l, epcs: [], qty: l.qty - l.epcs.length * 1000 })).filter((l) => l.qty > 0) })
    if (epcs.length) await this.addTags(epcs)
  }
  dropHeld(i: number) { void this.release(this.state.held[i].lines.flatMap((l) => l.epcs)); const held = this.state.held.filter((_, n) => n !== i); this.set({ held }); void setValue('held', held) }

  priced(cart = this.state.cart, date = this.today): PriceResult {
    const c = this.state.catalog!
    return price({
      lines: cart.lines.map((l) => { const g = this.byId.get(l.variantId); return { variantId: l.variantId, categoryId: g?.categoryId ?? '', qty: l.qty, unitPrice: l.unitPrice, taxBp: this.taxBp(l, cart), discountBp: l.discountBp, discountAmount: l.discountAmount, labelTotal: l.labelTotal } }),
      promos: c.promotions, storeId: c.store.id, date, pricesIncludeTax: c.store.pricesIncludeTax, coupon: cart.coupon, cartDiscountBp: cart.cartDiscountBp, cartDiscountAmount: cart.cartDiscountAmount,
    })
  }

  // ---------- RFID ----------

  private listen() {
    const want = !!this.state.user && !this.state.user.offline && this.state.online && typeof EventSource !== 'undefined'
    if (!want || (this.reads && this.reads.readyState !== EventSource.CLOSED)) return
    const es = new EventSource('/api/till/reads' + query({ asTill: this.here, since: this.lastRead }))
    this.reads = es
    es.onopen = () => this.set({ readerLive: true })
    es.onerror = () => this.set({ readerLive: false })
    es.onmessage = (m) => { this.lastRead = m.lastEventId; const r = JSON.parse(m.data) as { epc: string; product: string | null; status: string; where?: string | null }; if (r.status === 'door-alarm') this.atDoor(r.epc, r.product, r.where); else this.seen(r.epc, r.product, r.status) }
  }

  private atDoor(epc: string, product: string | null, where?: string | null) {
    this.set({ alarms: [{ key: epc + Date.now(), item: product ?? 'Unknown item', where: where ?? 'the door', at: Date.now() }, ...this.state.alarms.filter((a) => !a.key.startsWith(epc))].slice(0, 20) })
  }
  /** Here only. The office still has it on its list until someone marks it as checked. */
  endAlarm() { this.set({ alarms: [] }) }

  private note(epc: string, text: string, state: FeedItem['state'], why?: string) {
    this.set({ feed: [{ key: ++this.feedKey, epc, text, state, at: Date.now(), why }, ...this.state.feed.filter((f) => f.epc !== epc)].slice(0, 200) })
  }

  /**
   * These pieces were taken out of the cart or brought back, and may still lie on the reader. A reader loses sight of a weak tag now and then
   * and tells about it again, which must not put a returned item on the next customer's receipt.
   */
  putAside(epcs: string[]) { for (const e of epcs) this.aside.set(e, Date.now()) }
  private isAside(epc: string) {
    const last = this.aside.get(epc)
    if (last === undefined) return false
    if (Date.now() - last > ASIDE) { this.aside.delete(epc); return false }
    this.aside.set(epc, Date.now())
    return true
  }

  /** One beep for a whole basket, not one for every piece in it. */
  private newBulk = bulkStarts()

  private seen(epc: string, product: string | null, status: string) {
    if (this.state.cart.lines.some((l) => l.epcs.includes(epc))) return
    if (!product) { this.note(epc, 'Unknown tag. It is not linked to a product.', 'unknown'); return }
    this.note(epc, product, 'seen')
    if (!this.state.autoTags || !this.state.shift || (status !== 'in-stock' && status !== 'missing') || this.isAside(epc)) { if (status === 'sold') this.note(epc, `${product}: already sold`, 'refused'); return }
    // A basket of tags arrives within a moment. Ask about them together.
    this.pending.push(epc)
    this.pendingTimer ??= setTimeout(() => { const batch = this.pending; this.pending = []; this.pendingTimer = null; void this.addTags(batch).then((r) => { if (r.added && this.newBulk(performance.now())) beep() }) }, 180)
  }

  setAutoTags(on: boolean) { this.set({ autoTags: on }) }

  /** Puts tagged items in the cart. Each tag is reserved first, so two tills can never sell the same item. */
  async addTags(raw: string[]): Promise<{ added: number; refused: string[] }> {
    const inCart = new Set(this.state.cart.lines.flatMap((l) => l.epcs))
    const epcs = [...new Set(raw.map(cleanEpc).filter((e): e is string => !!e))].filter((e) => !inCart.has(e))
    if (epcs.length === 0) return { added: 0, refused: [] }
    let answers: { epc: string; ok: boolean; variantId: string | null; reason: string | null }[]
    try { answers = await api<typeof answers>('/till/claim', { body: { epcs }, timeout: 6000 }) } catch (e) {
      if (!(e instanceof Offline) && !(e instanceof ApiError && e.status === 401)) throw e
      if (e instanceof Offline) this.set({ online: false })
      // No connection: go by the last tag list, and let the server check again when the sale is sent.
      answers = epcs.map((epc) => {
        const v = this.itemOf(epc)
        const sold = this.soldTags.has(epc)
        return { epc, ok: !!v && !sold, variantId: v, reason: sold ? 'This item has already been sold.' : v ? null : 'This tag is not in the list saved on this till.' }
      })
    }
    const refused: string[] = []
    let added = 0
    for (const a of answers) {
      const g = a.variantId ? this.byId.get(a.variantId) : undefined
      if (this.state.cart.lines.some((l) => l.epcs.includes(a.epc))) continue
      if (!a.ok || !g || g.taxBp === null) {
        const why = a.reason ?? (g ? `No tax rate is set for ${g.name}.` : 'This product is not on sale.')
        refused.push(why); this.note(a.epc, g ? `${g.name}: ${why}` : why, a.variantId ? 'refused' : 'unknown', why)
        if (a.ok) void this.release([a.epc])
        continue
      }
      this.add(g, 1000, [a.epc]); added++
      this.aside.delete(a.epc)
      this.note(a.epc, g.label ? `${g.name}, ${g.label}` : g.name, 'added')
    }
    return { added, refused }
  }

  /**
   * What was read and is not in the cart, and every tag that is. The second part comes from the cart, which outlives a reload of the page;
   * the list of reads does not.
   */
  tagList(): { out: FeedItem[]; cart: { epc: string; text: string }[] } {
    const cart = this.state.cart.lines.flatMap((l) => {
      const g = this.byId.get(l.variantId), text = !g ? 'No longer on sale' : g.label ? `${g.name}, ${g.label}` : g.name
      return l.epcs.map((epc) => ({ epc, text }))
    })
    const inCart = new Set(cart.map((c) => c.epc))
    return { out: this.state.feed.filter((f) => !inCart.has(f.epc)), cart }
  }

  /** Adds everything that lies on this till's reader now, also what it was told about before. Says what happened. */
  async addLying(): Promise<string> {
    const { readers, epcs } = await api<{ readers: number; epcs: string[] }>('/till/reads/now')
    if (!readers) { await this.refresh(); throw new Error(readerTrouble(this.state.reader, this.state.till!.name) ?? 'This till has no reader.') }
    if (!epcs.length) throw new Error(this.state.reader?.problem ? readerTrouble(this.state.reader, this.state.till!.name)! : 'The reader sees no tags.')
    const there = new Set([...epcs, ...this.state.cart.lines.flatMap((l) => l.epcs)])
    this.set({ feed: this.state.feed.filter((f) => there.has(f.epc)) })
    const { added, refused } = await this.addTags(epcs)
    if (!added && !refused.length) return 'Everything on the reader is in the cart.'
    return `${added} added to the cart.${refused.length ? ` ${refused.length} not added. The RFID list (F8) says why.` : ''}`
  }

  private async release(epcs: string[]) { this.putAside(epcs); if (epcs.length) await api('/till/release', { body: { epcs } }).catch(() => {}) }

  // ---------- finishing a sale ----------

  /** What is left to pay in cash after other payments, rounded to real coins. */
  cashDue(total: number, others: Payment[]) {
    const left = total - others.reduce((s, p) => s + p.amount, 0)
    const rounding = cashRounding(left, this.state.catalog!.store.cashRounding)
    return { left, rounding, due: left + rounding }
  }

  async finish(payments: Payment[], rounding: number, tendered?: number): Promise<Sold> {
    const { cart, catalog, till, shift, user, online } = this.state
    if (!shift || !user || !catalog || !till) throw new Error('Open a shift before selling.')
    if (cart.lines.length === 0) throw new Error('The cart is empty.')
    if (cart.lines.some((l) => (this.byId.get(l.variantId)?.taxBp ?? null) === null)) throw new Error('An item in the cart has no tax rate, or is no longer on sale. Remove it first.')
    const at = this.now()
    const p = this.priced(cart, dateIn(catalog.store.timeZone, at))
    if (payments.reduce((s, x) => s + x.amount, 0) !== p.total + rounding) throw new Error('The payments do not match the total. Check the amounts and try again.')
    const seq = this.seq + 1
    const receiptNo = `${catalog.store.code}-${till.number}-${String(seq).padStart(6, '0')}`
    const lines = cart.lines.map((l, i) => {
      const g = this.byId.get(l.variantId)!
      return { id: l.id, variantId: l.variantId, qty: l.qty, unitPrice: l.unitPrice, discountBp: l.discountBp, discountAmount: l.discountAmount, discount: p.lines[i].discount, discountName: p.lines[i].discountName, taxBp: this.taxBp(l, cart), tax: p.lines[i].tax, total: p.lines[i].total, description: g.label ? `${g.name}, ${g.label}` : g.name, epcs: l.epcs, labelTotal: l.labelTotal ?? null }
    })
    const id = uuid()
    const data = {
      id, shiftId: shift.id, receiptNo, soldAt: at.toISOString(), userId: user.id, customerId: cart.customer?.id ?? null, coupon: cart.coupon || null, cartDiscountBp: cart.cartDiscountBp, cartDiscountAmount: cart.cartDiscountAmount,
      gross: p.gross, discount: p.discount, tax: p.tax, total: p.total, rounding, offline: !online || user.offline, lines, payments, approvals: cart.approvals,
      shipTo: cart.shipTo || null, note: cart.saleNote || null, orders: cart.lines.flatMap((l) => (l.orderId ? [l.orderId] : [])),
    }
    const sold: Sold = {
      id, receiptNo, kind: 'sale', soldAt: data.soldAt, cashier: user.fullName, customer: cart.customer?.name ?? null, gross: p.gross, discount: p.discount, tax: p.tax, total: p.total, rounding, payments, shiftId: shift.id, tillId: till.id, till: till.name, tendered, billTo: cart.billTo, shipTo: cart.shipTo, note: cart.saleNote,
      change: tendered === undefined ? 0 : tendered - (payments.find((x) => x.method === 'cash')?.amount ?? 0), lines: lines.map((l) => ({ ...l, message: this.byId.get(l.variantId)?.receiptMessage || undefined, epcs: l.epcs.join(','), serials: l.epcs.map((e) => this.serialOf(e)).filter(Boolean).join(', ') })),
    }
    // The sale, its receipt number and the empty cart are saved together, before anything else happens.
    await this.record('sale', data, ({ kv, sales }) => { kv.put(seq, 'seq'); kv.put(emptyCart(), 'cart'); sales.put(sold) })
    this.seq = seq
    this.set({ cart: emptyCart(), lastGood: null })
    return sold
  }

  /** A receipt number for something done directly on the server, such as a return. Never given out twice. */
  async takeReceiptNo() {
    this.seq += 1
    await setValue('seq', this.seq)
    return `${this.state.catalog!.store.code}-${this.state.till!.number}-${String(this.seq).padStart(6, '0')}`
  }

  recent = () => recentSales<Sold>()
}

export const till = new Till()
export const useTill = () => useSyncExternalStore(till.subscribe, till.snapshot)
