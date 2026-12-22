import 'fake-indexeddb/auto'
import { IDBFactory } from 'fake-indexeddb'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

type Json = Record<string, any>
const storeId = 'store-1', tea = 'tea', soap = 'soap', gift = 'gift', shirt = 'shirt', odd = 'odd', meat = 'meat', phone = 'phone', repair = 'repair'
const tag = (n: number) => '3034F' + String(n).padStart(19, '0')

/** Stands in for the server. Keeps what it was sent, by id, the way the real one does. */
class Server {
  up = true
  loseReply = 0
  got = new Map<string, Json>()
  sends = 0
  refuse = new Set<string>()
  pins: Record<string, string> = { '103': '482915', '102': '775031' }
  perms: Record<string, string[]> = { '103': ['sell'], '102': ['sell', 'discount', 'oversell'] }
  claimedElsewhere = new Set<string>()
  lying: string[] | null = null
  reader: Json | null = null
  stock: Json[] = [{ v: tea, q: 5000 }, { v: soap, q: 2000 }, { v: shirt, q: 3000 }, { v: odd, q: 9000 }, { v: meat, q: 50000 }, { v: phone, q: 2000 }]
  shifts: Record<string, Json | null> = { t1: null, t2: null }
  get shift() { return this.shifts.t1 }
  set shift(s: Json | null) { this.shifts.t1 = s }
  /** The tills this browser has keys for, and which till each record was sent as. */
  keys = ['t1']
  sentAs = new Map<string, string>()
  signOuts = 0
  data(id = 't1'): Json {
    const n = id === 't1' ? 1 : 2
    const product = (id: string, name: string, price: number, more: Json = {}) => ({ id: 'p-' + id, name, categoryId: 'c', taxRateId: 'gst', kind: 'standard', unit: 'pc', soldByWeight: false, trackRfid: false, trackExpiry: false, variants: [{ id, label: '', sku: id.toUpperCase(), barcode: null, price }], ...more })
    return {
      catalogVersion: 1, stockVersion: 1, serverTime: new Date().toISOString(), till: { id, number: n, name: 'Till ' + n, lastReceiptSeq: this.sales().filter((x) => this.sentAs.get(x.id) === id).length }, shift: this.shifts[id], reader: this.reader,
      catalog: {
        store: { id: storeId, code: 'LHR', name: 'Lahore', address: '', phone: '', taxNumber: '', timeZone: 'Asia/Karachi', currency: 'Rs', pricesIncludeTax: true, cashRounding: 100, receiptFooter: '' },
        categories: [{ id: 'c', name: 'All', colour: '#123456' }], taxRates: [{ id: 'gst', name: 'GST', rateBp: 1800 }],
        products: [product(tea, 'Tea', 42050), product(soap, 'Soap', 15000), product(gift, 'Gift', 50000, { kind: 'bundle' }), product(shirt, 'Shirt', 145000, { trackRfid: true }), product(odd, 'No tax set', 1000, { taxRateId: 'gone' }),
          product(meat, 'Meat', 43210, { unit: 'kg', soldByWeight: true, variants: [{ id: meat, label: '', sku: '04711', barcode: null, price: 43210 }] }), product(phone, 'Phone', 900000, { trackRfid: true, serialized: true }), product(repair, 'Repair', 50000, { kind: 'service' })],
        bundles: [{ bundleVariantId: gift, componentVariantId: tea, qty: 1000 }, { bundleVariantId: gift, componentVariantId: soap, qty: 2000 }], promotions: [], customers: [],
        settings: { business: 'Test', oversell: 'ask', card: true, wallet: true, account: true, pointValue: 100, scaleLabels: true, scalePrice: '99.99' },
      },
      stock: { levels: this.stock, tags: [...[1, 2, 3].map((n) => ({ e: tag(n), v: shirt })), { e: tag(8), v: phone, s: '330-8V5-7G0' }, { e: tag(9), v: phone, s: '338-8V5-8G1' }], expired: [] },
    }
  }
  fetch = async (url: string, init: RequestInit) => {
    if (!this.up) throw new TypeError('Failed to fetch')
    const path = String(url).replace('/api', '').split('?')[0]
    const body = init.body ? JSON.parse(String(init.body)) : {}
    const ok = (x: unknown) => new Response(JSON.stringify(x), { status: 200 })
    const no = (status: number, code: string) => new Response(JSON.stringify({ status, code, title: code }), { status })
    if ((init.headers as Json)['X-SMA-Request'] !== '1') return no(403, 'request.blocked')
    if (path === '/till/enrol') { const id = ({ 'CODE-TIL1': 't1', 'CODE-TIL2': 't2' } as Record<string, string>)[body.code]; if (!id) return no(401, 'till.code'); this.keys = [id, ...this.keys.filter((k) => k !== id)]; return ok({ id, name: id }) }
    const as = (init.headers as Json)['X-SMA-Till'] ?? this.keys[0]
    if (path.startsWith('/till/') && !this.keys.includes(as)) return no(401, 'till.unknown')
    if (path === '/till/choices') return ok(['t1', 't2'].map((id) => ({ id, name: id, storeId, store: 'Lahore', ready: this.keys.includes(id), shiftOpen: !!this.shifts[id] })))
    if (path === '/till/data') return ok(this.data(as))
    if (path === '/till/signin') return this.pins[body.staffCode] === body.pin ? ok({ id: 'u' + body.staffCode, fullName: 'Staff ' + body.staffCode, staffCode: body.staffCode, perms: this.perms[body.staffCode], offlineHours: 12 }) : no(401, 'auth.failed')
    if (path === '/auth/signout') { this.signOuts++; return new Response(null, { status: 204 }) }
    if (path === '/till/pin') { const who = Object.keys(this.pins).find((k) => this.pins[k] === body.current); if (!who) return no(401, 'auth.failed'); this.pins[who] = body.next; return ok({ offlineHours: 12 }) }
    if (path === '/auth/profile') return ok({ fullName: body.fullName.trim(), phone: body.phone })
    if (path === '/till/reads/now') return ok({ readers: this.lying ? 1 : 0, epcs: this.lying ?? [] })
    if (path === '/till/claim') return ok(body.epcs.map((epc: string) => ({ epc, ok: !this.claimedElsewhere.has(epc), variantId: epc === tag(8) || epc === tag(9) ? phone : shirt, reason: this.claimedElsewhere.has(epc) ? "This item is in another till's cart." : null })))
    if (path === '/till/sync') {
      this.sends++
      const results = body.events.map((e: Json) => {
        if (this.refuse.has(e.data.receiptNo)) return { id: e.data.id, status: 'refused', code: 'sale.sums', message: 'This sale does not add up.' }
        this.sentAs.set(e.data.id, as)
        if (e.type === 'shift.open') this.shifts[as] = { id: e.data.id, openedAt: e.data.at, openingCash: e.data.openingCash, openedBy: e.data.userId }
        if (e.type === 'shift.close') this.shifts[as] = null
        this.got.set(e.type + e.data.id, e.data)
        return { id: e.data.id, status: 'done' }
      })
      if (this.loseReply-- > 0) throw new TypeError('Failed to fetch')
      return ok({ results })
    }
    return ok({})
  }
  sales() { return [...this.got.values()].filter((x) => x.receiptNo) }
}

let server: Server
let Till: typeof import('../src/till/engine').Till
let storage: typeof import('../src/till/storage')
beforeEach(async () => {
  vi.useRealTimers()
  server = new Server()
  vi.stubGlobal('indexedDB', new IDBFactory())
  vi.stubGlobal('navigator', {})
  vi.stubGlobal('window', new EventTarget())
  vi.stubGlobal('fetch', (u: string, i: RequestInit) => server.fetch(u, i))
  vi.resetModules()
  ;({ Till } = await import('../src/till/engine'))
  storage = await import('../src/till/storage')
})
// A till keeps sending in the background. Let it finish, or it would talk to the next test's server.
const used: InstanceType<typeof Till>[] = []
afterEach(async () => { server.up = true; server.loseReply = 0; for (const t of used.splice(0)) if (t.state.phase === 'ready') { await t.beat(); await t.flush() } })
const settle = async (t: InstanceType<typeof Till>) => { await t.flush(); await t.flush() }
async function open(staff = '103') {
  const t = new Till()
  used.push(t)
  await t.start()
  await t.signIn(staff, server.pins[staff])
  if (!t.state.shift) { await t.openShift(500000); await settle(t) }
  return t
}
const sell = async (t: InstanceType<typeof Till>, id = tea, qty = 1000) => {
  t.add(t.good(id)!, qty)
  const { due, rounding } = t.cashDue(t.priced().total, [])
  return t.finish([{ method: 'cash', amount: due }], rounding, due)
}

describe('the ways Retail Plus finds an item', () => {
  it('finds a stock code, also from a Code 39 scanner that sends the stars', async () => {
    const t = await open()
    expect([t.find('tea'), t.find(' TEA '), t.find('*TEA*')].map((g) => g?.id)).toEqual([tea, tea, tea])
    expect(t.find('*')).toBeUndefined()
  })
  it('reads a scale label: stock code, price, and the weight that price stands for', async () => {
    const t = await open()
    // 2 04711 0 8765 and its check digit. Some scanners put a 0 in front.
    const label = '204711087651'
    const s = t.scale(label)
    if (!s || typeof s === 'string') throw new Error('not read: ' + s)
    expect([s.good.id, s.total, s.qty]).toEqual([meat, 8765, 203])
    expect(t.scale('0' + label)).toEqual(s)
    expect(t.scale(label.slice(0, 11) + '4')).toBeNull() // a misread digit
    t.add(s.good, s.qty, [], s.total)
    t.add(s.good, s.qty, [], s.total)
    expect(t.state.cart.lines).toHaveLength(2) // two packets, not one
    expect(t.priced().total).toBe(2 * 8765)
    // Changing the weight by hand goes back to the normal sum.
    t.change(t.state.cart.lines[0].id, { qty: 1000 })
    expect(t.priced().total).toBe(43210 + 8765)
  })
  it('says why a scale label cannot be used', async () => {
    const t = await open()
    expect(t.scale('299999087653')).toMatch('99999')
    t.state.catalog!.settings.scaleLabels = false
    expect(t.scale('204711087651')).toBeNull()
  })
  it('finds a serial number, sells that piece, and prints it on the receipt', async () => {
    const t = await open()
    expect(t.pieces({ good: t.good(phone)! }).map((p) => p.serial)).toEqual(['330-8V5-7G0', '338-8V5-8G1'])
    const [p] = t.pieces({ serial: '338-8v5-8g1' })
    expect((await t.addTags([p.epc])).added).toBe(1)
    expect(t.pieces({ good: t.good(phone)! })).toHaveLength(1)
    const { due, rounding } = t.cashDue(t.priced().total, [])
    const r = await t.finish([{ method: 'cash', amount: due }], rounding, due)
    expect(r.lines[0]).toMatchObject({ epcs: tag(9), serials: '338-8V5-8G1' })
    await settle(t)
    expect(server.sales()[0].lines[0].epcs).toEqual([tag(9)])
  })
  it('finds pieces by a part of the EPC or serial number', async () => {
    const t = await open()
    expect(t.pieces({ part: '8g1' }).map((p) => p.epc)).toEqual([tag(9)])
    expect(t.pieces({ part: '3034 F000' })).toHaveLength(5)
  })
  it('never runs out of a service', async () => {
    const t = await open()
    expect(t.problem(t.good(repair)!, 5000)).toBeNull()
  })
  it('tells the next receipt number', async () => {
    const t = await open()
    expect(t.nextReceipt).toBe('LHR-1-000001')
    await sell(t)
    expect(t.nextReceipt).toBe('LHR-1-000002')
  })
})

describe('selling', () => {
  it('sends a sale with everything the server needs to check it', async () => {
    const t = await open()
    const r = await sell(t)
    await settle(t)
    const [s] = server.sales()
    expect(r.receiptNo).toBe('LHR-1-000001')
    expect(s).toMatchObject({ receiptNo: 'LHR-1-000001', userId: 'u103', total: 42050, tax: 6414, gross: 42050, discount: 0, rounding: 50, offline: false, payments: [{ method: 'cash', amount: 42100 }] })
    expect(s.lines[0]).toMatchObject({ variantId: tea, qty: 1000, unitPrice: 42050, taxBp: 1800, tax: 6414, total: 42050 })
    expect(t.state.waiting).toBe(0)
    expect(t.state.cart.lines).toEqual([])
  })
  it('refuses a product with no tax rate', async () => {
    const t = await open()
    expect(t.problem(t.good(odd)!, 1000)?.kind).toBe('tax')
    t.add(t.good(odd)!)
    await expect(t.finish([{ method: 'cash', amount: 1000 }], 0)).rejects.toThrow('no tax rate')
  })
  it('refuses payments that do not match', async () => {
    const t = await open()
    t.add(t.good(tea)!)
    await expect(t.finish([{ method: 'card', amount: 42000 }], 0)).rejects.toThrow('do not match')
    expect(t.state.cart.lines).toHaveLength(1)
  })
  it('counts what is in the cart, in bundles and not yet sent', async () => {
    const t = await open()
    expect(t.available(t.good(tea)!)).toBe(5000)
    expect(t.available(t.good(gift)!)).toBe(1000) // two soaps each, two soaps left
    t.add(t.good(gift)!)
    expect(t.available(t.good(tea)!)).toBe(4000)
    expect(t.problem(t.good(soap)!, 1000)?.kind).toBe('stock')
    t.clear()
    server.up = false
    await sell(t, tea, 4000)
    expect(t.available(t.good(tea)!)).toBe(1000)
  })
  it('does not finish a sale it could not save', async () => {
    const t = await open()
    t.add(t.good(tea)!)
    const add = vi.spyOn(IDBObjectStore.prototype, 'add').mockImplementation(() => { throw new DOMException('full', 'QuotaExceededError') })
    await expect(t.finish([{ method: 'card', amount: 42050 }], 0)).rejects.toThrow()
    add.mockRestore()
    expect(t.state.cart.lines).toHaveLength(1)
    expect((await t.finish([{ method: 'card', amount: 42050 }], 0)).receiptNo).toBe('LHR-1-000001')
  })
})

describe('with no connection', () => {
  it('keeps selling, survives a restart, then sends everything once and in order', async () => {
    const t = await open()
    await sell(t); await settle(t)
    server.up = false
    const a = await sell(t), b = await sell(t, soap)
    await settle(t)
    expect([a.receiptNo, b.receiptNo]).toEqual(['LHR-1-000002', 'LHR-1-000003'])
    expect(t.state.waiting).toBe(2)

    const again = new Till() // the browser was closed and opened
    used.push(again)
    await again.start()
    expect(again.state.phase).toBe('ready')
    expect(again.state.waiting).toBe(2)
    expect(again.state.shift?.id).toBe(t.state.shift?.id)
    await again.signIn('103', server.pins['103'])
    expect(again.state.user?.offline).toBe(true)
    expect((await sell(again)).receiptNo).toBe('LHR-1-000004')

    server.up = true
    await again.beat(); await settle(again)
    expect(server.sales().map((s) => s.receiptNo)).toEqual(['LHR-1-000001', 'LHR-1-000002', 'LHR-1-000003', 'LHR-1-000004'])
    expect(server.sales()[3].offline).toBe(true)
    expect(again.state.waiting).toBe(0)
  })
  it('never sends a sale twice when the reply was lost', async () => {
    const t = await open()
    server.loseReply = 1
    await sell(t); await settle(t)
    await t.beat(); await settle(t)
    expect(server.sales()).toHaveLength(1)
    expect(t.state.waiting).toBe(0)
    expect((await sell(t)).receiptNo).toBe('LHR-1-000002')
  })
  it('shows a refused sale and lets the rest through', async () => {
    const t = await open()
    server.up = false
    await sell(t); await sell(t); await sell(t)
    server.refuse.add('LHR-1-000002')
    server.up = true
    await t.beat(); await settle(t)
    expect(server.sales().map((s) => s.receiptNo)).toEqual(['LHR-1-000001', 'LHR-1-000003'])
    expect(t.state.refused).toHaveLength(1)
    expect(t.state.refused[0].message).toContain('does not add up')
    expect(t.state.waiting).toBe(0)
  })
  it('can open and close a shift, and the server hears about both', async () => {
    const t = await open()
    server.up = false
    await t.closeShift(500000, '')
    expect(t.state.shift).toBeNull()
    await t.openShift(100000)
    const mine = t.state.shift!.id
    server.up = true
    await t.beat(); await settle(t)
    expect(server.shift?.id).toBe(mine)
    expect(t.state.shift?.id).toBe(mine)
  })
  it('marks an offline approval so it is reviewed later', async () => {
    const t = await open()
    await t.signIn('102', server.pins['102']); await t.signIn('103', server.pins['103'])
    server.up = false
    const yes = await t.approve('102', server.pins['102'], 'discount')
    expect(yes).toEqual({ permission: 'discount', userId: 'u102' })
    await expect(t.approve('103', server.pins['103'], 'discount')).rejects.toThrow('not allowed')
  })
})

/** What the page does after another till is chosen: everything in memory is gone, what is on disk stays. */
async function startAgain() {
  vi.resetModules()
  ;({ Till } = await import('../src/till/engine'))
  storage = await import('../src/till/storage')
  const t = new Till()
  used.push(t)
  await t.start()
  return t
}

describe('one browser that opens several tills', () => {
  it('keeps each till’s drawer, cart, receipts and numbers apart', async () => {
    let t = await open()
    await sell(t)
    await settle(t)
    t.add(t.good(soap)!)
    expect(t.state.tills.map((x) => [x.id, x.ready])).toEqual([['t1', true], ['t2', false]])
    await expect(t.enrol('WRONG-ONE')).rejects.toThrow('till.code')
    expect(await t.enrol('CODE-TIL2')).toBe(true)
    expect(t.state.till?.id).toBe('t1') // this page stays what it was until it starts again

    t = await startAgain()
    expect(t.state).toMatchObject({ phase: 'ready', till: { id: 't2' }, shift: null, held: [], cart: { lines: [] } })
    expect(t.state.tills.every((x) => x.ready)).toBe(true)
    expect(await storage.recentSales()).toEqual([])
    await t.signIn('103', server.pins['103'])
    await t.openShift(100000)
    await settle(t)
    await sell(t)
    await settle(t)
    const last = server.sales().at(-1)!
    expect([last.receiptNo, server.sentAs.get(last.id)]).toEqual(['LHR-2-000001', 't2'])

    expect(await t.choose('t2')).toBe(false) // already here
    expect(await t.choose('t1')).toBe(true)
    t = await startAgain()
    expect(t.state).toMatchObject({ till: { id: 't1' }, shift: { openingCash: 500000 } })
    expect(t.state.cart.lines.map((l) => l.variantId)).toEqual([soap])
    expect(await storage.recentSales()).toHaveLength(1)
    await t.signIn('103', server.pins['103'])
    await t.finish([{ method: 'cash', amount: 15000 }], 0, 15000)
    await settle(t)
    const mine = server.sales().at(-1)!
    expect([mine.receiptNo, server.sentAs.get(mine.id)]).toEqual(['LHR-1-000002', 't1'])
  }, 30000)
  it('does not leave a till while its sales wait to be sent', async () => {
    server.keys = ['t1', 't2']
    const t = await open()
    server.up = false
    await sell(t)
    await settle(t)
    await expect(t.choose('t2')).rejects.toThrow('needs a connection')
    server.up = true
    await t.refresh()
    expect(t.state.waiting).toBe(1)
    expect(await t.choose('t2')).toBe(true) // sent on the way out
    expect(t.state.waiting).toBe(0)
    expect(server.sentAs.get(server.sales()[0].id)).toBe('t1')
  })
  it('does not let someone into a till offline because they used the other one', async () => {
    let t = await open()
    await settle(t)
    await t.enrol('CODE-TIL2')
    t = await startAgain()
    server.up = false
    await expect(t.signIn('103', server.pins['103'])).rejects.toThrow('has not signed in on this till')
  })
  it('asks for a code, and offers the others, when its own key was taken away', async () => {
    const t = await open()
    await settle(t)
    server.keys = ['t2']
    await t.refresh()
    expect(t.state).toMatchObject({ phase: 'enrol', user: null })
    await t.loadTills()
    expect(t.state.tills.filter((x) => x.ready).map((x) => x.id)).toEqual(['t2'])
    expect(await t.choose('t2')).toBe(true)
    expect((await startAgain()).state).toMatchObject({ phase: 'ready', till: { id: 't2' } })
  })
})

describe('logging out', () => {
  const staff = { id: 'u103', fullName: 'Staff 103', staffCode: '103', perms: ['sell'] }
  it('keeps the unfinished sale for the next person', async () => {
    const t = await open()
    t.add(t.good(tea)!, 1000)
    t.lock()
    expect(t.state.user).toBeNull()
    await t.signIn('102', server.pins['102'])
    expect(t.state.cart.lines).toHaveLength(1)
    expect(server.signOuts).toBe(1)
  })
  it('without a connection does not let the next page back in without a PIN', async () => {
    const t = await open()
    await settle(t)
    server.up = false
    t.lock()
    await vi.waitFor(async () => expect(await storage.getValue('left')).toBe(true))
    expect(server.signOuts).toBe(0)
    server.up = true
    await t.resume(staff) // the server has not heard yet, so it still knows the old sign-in
    expect(t.state.user).toBeNull()
    expect(server.signOuts).toBe(1)
    await t.resume(staff) // after that, a real sign-in is carried on with as before
    expect(t.state.user).toMatchObject({ id: 'u103' })
  })
  it('tells the server by itself when the connection is back', async () => {
    const t = await open()
    await settle(t)
    server.up = false
    t.lock()
    await vi.waitFor(async () => expect(await storage.getValue('left')).toBe(true))
    server.up = true
    await t.beat()
    expect(server.signOuts).toBe(1)
    await t.beat()
    expect(server.signOuts).toBe(1)
  })
})

describe('signing in with no connection', () => {
  it('works only for someone who signed in here before', async () => {
    const t = await open()
    server.up = false
    await t.signIn('103', server.pins['103'])
    expect(t.state.user).toMatchObject({ id: 'u103', offline: true, perms: ['sell'] })
    await expect(t.signIn('102', server.pins['102'])).rejects.toThrow('has not signed in on this till')
  })
  it('locks after five wrong PINs, even for the right one', async () => {
    const t = await open()
    server.up = false
    for (let i = 0; i < 5; i++) await expect(t.signIn('103', '000111')).rejects.toThrow('did not match')
    await expect(t.signIn('103', server.pins['103'])).rejects.toThrow('Too many wrong tries')
  }, 20000)
  it('stops after the allowed hours, and cannot be stretched by turning the clock back', async () => {
    const { checkOffline, remember } = await import('../src/till/pin')
    const who = { id: 'u1', fullName: 'A', staffCode: '900', perms: ['sell'] }
    const at = Date.parse('2026-12-18T08:00:00Z'), hour = 3_600_000
    await remember(who, '482915', 12, at)
    await expect(checkOffline('900', '482915', at + 11 * hour)).resolves.toMatchObject({ id: 'u1' })
    await expect(checkOffline('900', '482915', at + 13 * hour)).rejects.toThrow('more than 12 hours')
    await expect(checkOffline('900', '482915', at - 2 * hour)).rejects.toThrow('more than 12 hours')
  })
  it('takes a PIN and a name changed on this till, and no longer the old ones', async () => {
    const t = await open()
    await expect(t.changePin('000111', '640275')).rejects.toThrow()
    expect(t.state.user).not.toBeNull()
    await t.changePin('482915', '640275')
    await t.saveProfile({ fullName: ' Ayesha K ', phone: '' })
    expect(t.state.user).toMatchObject({ fullName: 'Ayesha K', offline: false })
    server.up = false
    await expect(t.signIn('103', '482915')).rejects.toThrow('did not match')
    await t.signIn('103', '640275')
    expect(t.state.user).toMatchObject({ fullName: 'Ayesha K', offline: true })
  }, 20000)
  it('forgets someone the server has turned away', async () => {
    const t = await open()
    server.pins['103'] = '918273' // changed in the office
    await expect(t.signIn('103', '482915')).rejects.toThrow()
    server.up = false
    await expect(t.signIn('103', '482915')).rejects.toThrow('has not signed in on this till')
  })
  it('never stores the PIN, and its key cannot be read out', async () => {
    await open()
    const key = await storage.getValue<CryptoKey>('device-key')
    expect(key!.extractable).toBe(false)
    await expect(crypto.subtle.exportKey('raw', key!)).rejects.toThrow()
    const saved = await storage.getValue<Json>('staff:103')
    expect(JSON.stringify(saved, (_, v) => (v instanceof ArrayBuffer ? Buffer.from(v).toString('latin1') : v))).not.toContain('482915')
  })
})

describe('RFID at the till', () => {
  it('adds a basket of tags as one line, each tag once', async () => {
    const t = await open()
    expect(await t.addTags([tag(1), tag(2), tag(1).toLowerCase()])).toEqual({ added: 2, refused: [] })
    await t.addTags([tag(2)])
    expect(t.state.cart.lines).toHaveLength(1)
    expect(t.state.cart.lines[0]).toMatchObject({ qty: 2000, epcs: [tag(1), tag(2)] })
  })
  it('does not count an item twice when its barcode was scanned first', async () => {
    const t = await open()
    t.add(t.good(shirt)!)
    await t.addTags([tag(1)])
    expect(t.state.cart.lines[0]).toMatchObject({ qty: 1000, epcs: [tag(1)] })
  })
  it("refuses an item in another till's cart", async () => {
    const t = await open()
    server.claimedElsewhere.add(tag(1))
    const r = await t.addTags([tag(1), tag(2)])
    expect(r.added).toBe(1)
    expect(r.refused[0]).toContain("another till's cart")
  })
  const reads = (t: InstanceType<typeof Till>, epc: string, status = 'in-stock') => (t as unknown as { seen(e: string, p: string, s: string): void }).seen(epc, 'Shirt', status)
  const inCart = (t: InstanceType<typeof Till>) => t.state.cart.lines.flatMap((l) => l.epcs)
  const moment = () => new Promise((r) => setTimeout(r, 260))
  it('a weak tag that comes and goes does not put a removed or returned item back in the cart', async () => {
    const t = await open()
    await t.addTags([tag(1), tag(2)])
    t.clear()
    t.putAside([tag(3)]) // a return
    for (const n of [1, 2, 3]) reads(t, tag(n))
    await moment()
    expect(inCart(t)).toEqual([])
    expect(t.state.feed.map((f) => f.state)).toEqual(['seen', 'seen', 'seen'])
    // Half a minute without a sign of it: somebody took it away and has brought it back.
    const late = Date.now() + 31_000, clock = vi.spyOn(Date, 'now').mockImplementation(() => late)
    reads(t, tag(3))
    clock.mockRestore()
    await moment()
    expect(inCart(t)).toEqual([tag(3)])
  })
  it('says in one sentence why tags were not added, for a minute', async () => {
    const { notAdded } = await import('../src/till/engine')
    const t = await open()
    server.claimedElsewhere.add(tag(1)); server.claimedElsewhere.add(tag(2))
    await t.addTags([tag(1), tag(2), tag(3)])
    const told = (now = Date.now()) => notAdded(t.state.feed, new Set(inCart(t)), now)
    expect(told()).toMatch(/^2 tags were not added\. .*another till's cart/)
    expect(told(Date.now() + 61_000)).toBeNull()
    server.claimedElsewhere.clear()
    await t.addTags([tag(1), tag(2)])
    expect(told()).toBeNull()
  })
  it('beeps once for a whole basket, and not for tags that are not added', async () => {
    let beeps = 0
    const part = () => ({ connect: (x: unknown) => x, start: () => { beeps++ }, stop() {}, frequency: {}, gain: { setValueAtTime() {}, linearRampToValueAtTime() {} } })
    vi.stubGlobal('AudioContext', class { currentTime = 0; resume = async () => {}; createOscillator = part; createGain = part })
    const t = await open()
    server.claimedElsewhere.add(tag(9))
    reads(t, tag(9)) // refused
    await moment()
    expect(beeps).toBe(0)
    reads(t, tag(1)); reads(t, tag(2))
    await moment()
    reads(t, tag(3)) // a weak one that answers a little later
    await moment()
    expect(inCart(t)).toHaveLength(3)
    expect(beeps).toBe(1)
  })
  it('lists every tag of the cart, also after the page was loaded again', async () => {
    const t = await open()
    await t.addTags([tag(1), tag(2), tag(3)])
    const again = new Till() // the page was loaded again, as for a new version
    used.push(again)
    await again.start()
    await again.signIn('103', server.pins['103'])
    for (const n of [1, 2, 3]) reads(again, tag(n))
    expect(again.tagList()).toMatchObject({ out: [], cart: [1, 2, 3].map((n) => ({ epc: tag(n), text: 'Shirt' })) })
    again.dropPiece(again.state.cart.lines[0].id, tag(2))
    reads(again, tag(2))
    const { out, cart } = again.tagList()
    expect(cart.map((c) => c.epc)).toEqual([tag(1), tag(3)])
    expect(out.map((f) => [f.epc, f.state])).toEqual([[tag(2), 'seen']])
  })
  it('taking off one tag lowers the quantity by one and leaves the other tags', async () => {
    const t = await open()
    await t.addTags([tag(1), tag(2), tag(3)])
    const id = t.state.cart.lines[0].id
    t.dropPiece(id, tag(2))
    expect(t.state.cart.lines[0]).toMatchObject({ qty: 2000, epcs: [tag(1), tag(3)] })
    expect(t.priced().total).toBe(290000)
    t.dropPiece(id, tag(2)) // pressed twice
    expect(t.state.cart.lines[0].qty).toBe(2000)
    reads(t, tag(2)) // it still lies there
    await moment()
    expect(t.state.cart.lines[0].qty).toBe(2000)
    t.dropPiece(id, tag(1)); t.dropPiece(id, tag(3))
    expect(t.state.cart.lines).toHaveLength(0)
  })
  it('adds everything on the reader when asked, also what was put aside', async () => {
    const t = await open()
    server.lying = []
    await expect(t.addLying()).rejects.toThrow('no tags')
    await t.addTags([tag(1)])
    t.clear()
    await t.addTags([tag(9)])
    t.clear()
    server.lying = [tag(1), tag(2), tag(3)]
    server.claimedElsewhere.add(tag(3))
    expect(await t.addLying()).toBe('2 added to the cart. 1 not added. The RFID list (F8) says why.')
    expect(inCart(t)).toEqual([tag(1), tag(2)])
    expect(t.state.feed.map((f) => f.epc)).not.toContain(tag(9)) // no longer there, so no longer listed
    server.lying = [tag(1), tag(2)]
    expect(await t.addLying()).toContain('Everything')
    expect(inCart(t)).toHaveLength(2)
  })
  it('says where the reader is when this till has none', async () => {
    const { readerTrouble } = await import('../src/till/engine')
    const t = await open()
    server.reader = { here: 0, problem: null, at: ['LHR till 1'] }
    await expect(t.addLying()).rejects.toThrow('Till 1 has no reader. The reader is set to LHR till 1.')
    expect(t.state.reader!.at).toEqual(['LHR till 1'])
    server.reader = { here: 1, problem: 'The reader does not answer.', at: [] }
    server.lying = []
    await t.beat()
    await expect(t.addLying()).rejects.toThrow('does not work now. The reader does not answer.')
    server.reader = { here: 1, problem: null, at: [] }
    await t.beat()
    expect(readerTrouble(t.state.reader, 'Till 1')).toBeNull()
    expect(readerTrouble({ here: 0, problem: null, at: [] }, 'Till 1')).toContain('An admin adds one')
  })
  it('sells known tags offline, but not the same one twice', async () => {
    const t = await open()
    server.up = false
    await t.addTags([tag(3)])
    await t.finish([{ method: 'card', amount: 145000 }], 0)
    expect((await t.addTags([tag(3)])).refused).toEqual(['This item has already been sold.'])
    expect((await t.addTags([tag(99)])).refused[0]).toContain('not in the list')
  })
})

it('a second window on the same computer does not start a second till', async () => {
  vi.stubGlobal('navigator', { locks: { request: async (_: string, __: unknown, f: (l: null) => unknown) => f(null) } })
  const t = new Till()
  await t.start()
  expect(t.state.phase).toBe('duplicate')
})
