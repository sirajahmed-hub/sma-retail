import { useCallback, useEffect, useMemo, useRef, useState, type KeyboardEvent as Press, type ReactNode } from 'react'
import { Banknote, BadgePercent, CirclePlus, ClipboardList, DoorClosed, DoorOpen, Eraser, HandCoins, History, ListPlus, LogOut, MapPin, MessageSquareText, Minus, MonitorSmartphone, Nfc, NotebookPen, Plus, Receipt as ReceiptIcon, RefreshCw, RotateCcw, Save, ScanBarcode, Search, ShoppingBasket, LayoutGrid, TicketPercent, Trash2, Undo2, UserRound, UserRoundPen, UserRoundPlus, UserRoundSearch, Wallet, X } from 'lucide-react'
import { messageOf } from '../lib/api'
import { cleanEpc } from '../lib/epc'
import { useNewVersion } from '../lib/offline'
import { day, money, percent, qty as showQty, rs } from '../lib/format'
import { cleanCode, isReceiptNo } from '../lib/codes'
import { Btn, Confirm, Empty, Field, FormModal, Modal, MoneyBox, usePrint, useToast } from '../lib/ui'
import { AddLyingBtn, CartDiscountDialog, CloseShiftDialog, DoneDialog, DrawerDialog, HeldDialog, HoldDialog, LineDialog, LogOutDialog, OffersDialog, PayDialog, PiecesDialog, ReceiptsDialog, SyncDialog, TagsDialog, TaxDialog, useApproval, WeightDialog } from './dialogs'
import { AlarmBar } from '../lib/alarm'
import { CustomerHistory, CustomerOrders, EditCustomer, FindCustomer, ShipToDialog } from './clients'
import { useScanner } from '../lib/scanner'
import { FindItem, type Found } from './FindItem'
import { named } from './look'
import { addressOf, notAdded, readerTrouble, till, useTill, type Good, type Line, type Sold } from './engine'
import { usesOffice } from '../lib/account'
import { ProfileDialog } from './Profile'
import { Receipt } from './Receipt'

type Dialog = 'pay' | 'discount' | 'coupon' | 'hold' | 'held' | 'receipts' | 'receipt' | 'return' | 'cash' | 'shift' | 'close' | 'tags' | 'sync' | 'offers' | 'clear' | 'me' | 'out' | 'find' | 'c-find' | 'c-new' | 'c-edit' | 'c-ship' | 'c-history' | 'orders' | 'tax' | null
type Menu = 'main' | 'clients' | 'credits' | 'special' | 'drawer'
type Key = { key: string; text: string; icon: ReactNode; act: () => void; off?: boolean; badge?: number; look?: string }

/** The POS STATION of Retail Plus: one sheet, one entry box, and a row of keys. Items are found by typing, not by looking at pictures. */
export function Sell() {
  const s = useTill()
  const say = useToast()
  const { print, paper } = usePrint()
  const ap = useApproval()
  const [dialog, setDialog] = useState<Dialog>(null)
  const [menu, setMenu] = useState<Menu>('main')
  const [weigh, setWeigh] = useState<{ good: Good; then: (q: number) => void } | null>(null)
  const [editing, setEditing] = useState<string | null>(null)
  const [choosing, setChoosing] = useState<{ title: string; good?: Good; serial?: string } | null>(null)
  const [instead, setInstead] = useState<{ good: Good; other: Good; why: string; anyway: () => void } | null>(null)
  const [sold, setSold] = useState<Sold | null>(null)
  const [q, setQ] = useState('')
  const [look, setLook] = useState({ text: '', many: 1 })
  const [touched, setTouched] = useState<{ id: string; newest: number } | null>(null)
  const scan = useRef<HTMLInputElement>(null)
  const store = s.catalog!.store, { cart } = s
  const priced = useMemo(() => till.priced(), [s.cart, s.catalog]) // eslint-disable-line
  const open = dialog !== null || !!weigh || !!editing || !!choosing || !!instead || !!sold || !!ap.dialog
  const server = s.online && !s.user?.offline
  const newVersion = useNewVersion()
  const trouble = s.readerLive ? readerTrouble(s.reader, s.till!.name) : null
  const left = s.shift ? notAdded(s.feed, new Set(s.cart.lines.flatMap((l) => l.epcs)), Date.now()) : null
  const rfid = !s.readerLive ? 'RFID off' : trouble ? (s.reader!.here ? 'Reader off' : 'No reader') : s.autoTags ? 'RFID on' : 'RFID paused'
  const printSale = useCallback((x: Sold, copy = false) => print(x.receiptNo, <Receipt sale={x} store={store} business={s.catalog!.settings.business} copy={copy} />), [print, store, s.catalog])

  // The keys work on one line: the one that was touched, or else the one that changed last.
  const newest = cart.lines.reduce((a, l) => Math.max(a, l.at), 0)
  const chosen = (touched?.newest === newest ? cart.lines.find((l) => l.id === touched.id) : undefined) ?? cart.lines.find((l) => l.at === newest)
  const choose = (id: string) => setTouched({ id, newest })
  const ready = !!s.shift && cart.lines.length > 0

  const tags = useCallback(async (epcs: string[]) => {
    if (!till.state.shift) { say('Open a shift before selling.', true); return }
    try { const r = await till.addTags(epcs); if (r.refused[0]) say(r.refused[0], true); else if (!r.added) say('That piece is already on this sale.', true) } catch (e) { say(messageOf(e), true) }
  }, [say])

  const add = useCallback((g: Good, qty = 1000, labelTotal?: number) => {
    if (!till.state.shift) { say('Open a shift before selling.', true); return }
    if (g.serialized && g.taxBp !== null) {
      if (till.pieces({ good: g }, 1).length) { setChoosing({ title: `Which ${g.name}?`, good: g }); return }
      say(`No serial number of ${g.name} is in stock. The receipt will not say which piece was sold.`, true)
    }
    const put = (n: number) => {
      const p = till.problem(g, n)
      if (p?.kind === 'tax') { say(p.text, true); return }
      if (!p) { till.add(g, n, [], labelTotal); return }
      const anyway = () => ap.need('oversell', (a) => { a.forEach((x) => till.addApproval(x)); till.add(g, n, [], labelTotal) }, p.text)
      const other = g.substituteId ? till.good(g.substituteId) : undefined
      if (p.kind === 'stock' && other && !till.problem(other, n)) setInstead({ good: g, other, why: p.text, anyway })
      else anyway()
    }
    if (g.byWeight && labelTotal === undefined) setWeigh({ good: g, then: put })
    else put(qty)
  }, [ap, say])

  const step = (l: Line, g: Good, by: number) => {
    const go = () => till.change(l.id, { qty: l.qty + by })
    const p = by > 0 ? till.problem(g, by) : null
    if (p) ap.need('oversell', (a) => { a.forEach((x) => till.addApproval(x)); go() }, p.text)
    else go()
  }

  // ---------- finding ----------

  const pick = (f: Found) => { setDialog(null); setQ(''); if (f.epc) void tags([f.epc]); else add(f.good, look.many * 1000) }
  const find = (text = '', many = 1) => { setLook({ text, many }); setDialog('find') }
  /** A scan is tried as every kind of code first: EPC, stock code, barcode, scale label, serial number. What is left is a name to look for. */
  const enter = () => {
    const raw = q.trim()
    if (!raw) return
    const epc = cleanEpc(raw)
    if (epc) { setQ(''); void tags([epc]); return }
    const many = /^(\d{1,3})\*(.+)$/.exec(raw) // "3*" before a code means three of them
    const code = many ? many[2] : raw, times = many ? Math.max(1, Number(many[1])) : 1
    const good = till.find(code)
    if (good) { setQ(''); add(good, times * 1000); return }
    const label = till.scale(code)
    if (label) { setQ(''); if (typeof label === 'string') say(label, true); else add(label.good, label.qty, label.total); return }
    const serials = till.pieces({ serial: code }, 20)
    if (serials.length === 1) { setQ(''); void tags([serials[0].epc]); return }
    if (serials.length > 1) { setQ(''); setChoosing({ title: 'More than one item has this serial number', serial: code }); return }
    if (isReceiptNo(code)) { setQ(''); setLook({ text: cleanCode(code), many: 1 }); setDialog('receipt'); return } // the barcode at the foot of a receipt
    if (/^\d{6,}$/.test(code)) { setQ(''); say(`No item has the code ${code}.`, true); return } // a barcode nobody knows is not a name
    const fits = named(s.goods, code)
    if (fits.length === 1) { setQ(''); add(fits[0], times * 1000) } else { setQ(''); find(code, times) }
  }
  const move = (e: Press) => {
    const way = e.key === 'ArrowDown' ? 1 : e.key === 'ArrowUp' ? -1 : 0
    if (way) { e.preventDefault(); if (chosen) { const next = cart.lines[cart.lines.indexOf(chosen) + way]; if (next) choose(next.id) } }
  }

  // ---------- keys ----------

  const go = (d: Dialog) => () => { setMenu('main'); setDialog(d) }
  const logOut = () => { if (s.shift || cart.lines.length) setDialog('out'); else till.lock() }
  const back: Key = { key: 'F12', text: 'Cancel', icon: <X size={22} />, act: () => setMenu('main') }
  const i = 22
  const menus: Record<Menu, Key[]> = {
    main: [
      { key: 'F12', text: 'Exit', icon: <LogOut size={i} />, act: logOut },
      { key: 'F11', text: 'Special', icon: <LayoutGrid size={i} />, act: () => setMenu('special') },
      { key: 'F2', text: 'Find Item', icon: <Search size={i} />, act: () => find(q.trim()) },
      { key: 'F6', text: 'Delete', icon: <Trash2 size={i} />, act: () => { const g = till.good(chosen!.variantId); till.remove(chosen!.id); say(`${g?.name ?? 'The line'} was taken off`) }, off: !chosen },
      { key: 'F9', text: 'Save', icon: <Save size={i} />, act: () => setDialog(cart.lines.length ? 'hold' : 'held'), off: !ready && !s.held.length, badge: s.held.length },
      { key: 'F5', text: 'Clients', icon: <UserRound size={i} />, act: () => setMenu('clients') },
      { key: 'F3', text: 'Credits', icon: <BadgePercent size={i} />, act: () => setMenu('credits') },
      { key: 'F10', text: 'Drawer', icon: <Wallet size={i} />, act: () => setMenu('drawer') },
      { key: 'F4', text: 'Pay', icon: <HandCoins size={26} />, act: () => setDialog('pay'), off: !ready, look: 'pay' },
    ],
    clients: [
      { key: 'F2', text: 'Find', icon: <UserRoundSearch size={i} />, act: go('c-find') },
      { key: 'F3', text: 'New', icon: <UserRoundPlus size={i} />, act: go('c-new'), off: !server },
      { key: 'F4', text: 'Edit', icon: <UserRoundPen size={i} />, act: go('c-edit'), off: !server || !cart.customer },
      { key: 'F5', text: 'Ship To', icon: <MapPin size={i} />, act: go('c-ship') },
      { key: 'F6', text: 'Clear', icon: <Eraser size={i} />, act: () => { till.setCustomer(null); setMenu('main') }, off: !cart.customer },
      { key: 'F7', text: 'History', icon: <History size={i} />, act: go('c-history'), off: !server || !cart.customer }, back,
    ],
    credits: [
      { key: 'F2', text: 'Discount', icon: <BadgePercent size={i} />, act: go('discount'), off: !ready },
      { key: 'F3', text: 'Coupon', icon: <TicketPercent size={i} />, act: go('coupon'), off: !ready },
      { key: 'F4', text: 'Return', icon: <RotateCcw size={i} />, act: go('return') },
      { key: 'F5', text: 'Offers', icon: <TicketPercent size={i} />, act: go('offers') }, back,
    ],
    drawer: [
      { key: 'F2', text: 'Open shift', icon: <DoorOpen size={i} />, act: go('shift'), off: !!s.shift },
      { key: 'F3', text: 'Cash in or out', icon: <Banknote size={i} />, act: go('cash'), off: !s.shift },
      { key: 'F4', text: 'Close shift', icon: <DoorClosed size={i} />, act: go('close'), off: !s.shift }, back,
    ],
    special: [
      { key: 'F2', text: 'Item detail', icon: <ListPlus size={i} />, act: () => { setMenu('main'); setEditing(chosen!.id) }, off: !chosen },
      { key: 'F3', text: 'Void', icon: <Eraser size={i} />, act: go('clear'), off: cart.lines.length === 0 },
      { key: 'F4', text: 'Recall', icon: <Undo2 size={i} />, act: go('held'), badge: s.held.length },
      { key: 'F5', text: 'Receipts', icon: <ReceiptIcon size={i} />, act: go('receipts') },
      { key: 'F6', text: 'Orders', icon: <ClipboardList size={i} />, act: go('orders'), off: !server },
      { key: 'F7', text: 'Taxes', icon: <NotebookPen size={i} />, act: go('tax'), off: cart.lines.length === 0 },
      { key: 'F8', text: 'RFID', icon: <Nfc size={i} />, act: go('tags') },
      { key: 'F9', text: 'Staff', icon: <UserRound size={i} />, act: go('me') }, back,
    ],
  }
  const keys = menus[menu]
  const now = useRef(keys)
  now.current = keys
  useScanner()
  // A scanner types wherever the cursor happens to be, so keep it in the entry box.
  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      // The browser's own F5, F6 and F12 would reload the page or leave it in the middle of a sale. Ctrl+F5 still reloads.
      if (/^F\d{1,2}$/.test(e.key) && !e.ctrlKey) {
        e.preventDefault()
        const k = now.current.find((k) => k.key === e.key)
        if (!open && k && !k.off && !e.repeat) k.act()
        else if (!open && !k && e.key === 'F8' && !e.repeat) setDialog('tags') // the list of tags is one press away from every menu that has no F8
        return
      }
      if (open) return
      if (e.key === 'Escape') { setMenu('main'); setQ(''); return }
      const t = e.target as HTMLElement
      if (e.key.length === 1 && !e.ctrlKey && !e.metaKey && !e.altKey && !/^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName) && !(e.key === ' ' && t.tagName === 'BUTTON')) scan.current?.focus()
    }
    window.addEventListener('keydown', key)
    return () => window.removeEventListener('keydown', key)
  }, [open])
  useEffect(() => { if (!open) scan.current?.focus() }, [open, menu])
  // The braces matter: newer browsers return something from scrollIntoView, and React would try to run it as a clean-up.
  useEffect(() => { document.querySelector('.bill [aria-selected=true]')?.scrollIntoView({ block: 'nearest' }) }, [chosen?.id, newest])

  // Nobody at the till for half an hour: log out. The cart stays. Shorter would send a cashier out between two customers.
  useEffect(() => {
    let t: ReturnType<typeof setTimeout>
    const reset = () => { clearTimeout(t); t = setTimeout(() => till.lock(), 30 * 60_000) }
    reset()
    const events = ['pointerdown', 'keydown'] as const
    events.forEach((e) => window.addEventListener(e, reset, true))
    return () => { clearTimeout(t); events.forEach((e) => window.removeEventListener(e, reset, true)) }
  }, [])
  // The server ended this session (signed in elsewhere, or switched off).
  useEffect(() => { const out = () => { if (till.state.user && !till.state.user.offline) till.lock() }; window.addEventListener('sma-signed-out', out); return () => window.removeEventListener('sma-signed-out', out) }, [])

  const line = editing ? cart.lines.find((l) => l.id === editing) : undefined
  const close = () => setDialog(null)
  const off = cart.cartDiscountAmount ? rs(cart.cartDiscountAmount) : cart.cartDiscountBp ? percent(cart.cartDiscountBp) : cart.coupon || 'None'
  const c = cart.customer
  // What the office wrote for the cashier about the item just added, and what is usually sold with it.
  const last = s.lastGood && cart.lines.some((l) => l.variantId === s.lastGood) ? till.good(s.lastGood) : undefined
  const along = last?.tagAlongId ? till.good(last.tagAlongId) : undefined
  const offerAlong = along && !cart.lines.some((l) => l.variantId === along.id) ? along : undefined

  return (
    <div className="till">
      <AlarmBar alarms={s.alarms} action="Close" onClose={() => till.endAlarm()} />
      <header className="till-top">
        <div className="brand"><img src="/icon.svg" alt="" /><span>{s.till?.name}<small>{store.name}</small></span></div>
        <button className="pill" type="button" onClick={() => setDialog('sync')}><i className={'lamp ' + (s.online ? 'on' : 'off')} />{s.online ? (s.waiting ? `Sending ${s.waiting}` : 'Online') : `Offline${s.waiting ? `, ${s.waiting} to send` : ''}`}{s.refused.length > 0 && `, ${s.refused.length} refused`}</button>
        <button className="pill" type="button" aria-label={'RFID tags. ' + rfid} title={trouble ?? undefined} onClick={() => setDialog('tags')}><i className={'lamp ' + (!s.readerLive || (trouble && (s.reader!.here || s.reader!.at.length)) ? 'off' : !trouble && s.autoTags ? 'on' : '')} /><Nfc size={16} aria-hidden /><span className="hide-m">{rfid}</span></button>
        <span className="grow" />
        {newVersion && <button className="bar-btn fresh" type="button" title="A new version is ready. The sale in the cart stays." onClick={() => location.reload()}><RefreshCw size={17} />Update</button>}
        {usesOffice(s.user!.perms) && <a className="bar-btn" href="/" target="_blank" rel="noopener" title="Opens the office beside the till"><MonitorSmartphone size={17} /><span className="hide-m">Office</span></a>}
        <button className="bar-btn" type="button" aria-label={`My profile, ${s.user!.fullName}`} title="Your details and PIN" onClick={() => setDialog('me')}><UserRound size={17} /><span className="hide-m">{s.user!.fullName.split(' ')[0]}</span></button>
        <button className="bar-btn" type="button" aria-label="Log out" title="Log out (F12)" onClick={logOut}><LogOut size={17} /><span className="hide-m">Log out</span></button>
      </header>

      <main className="station" aria-label="POS station">
        <div className="slip">
          <dl>
            <div><dt>Sold By</dt><dd className="clip">{s.user!.fullName}</dd></div>
            <div><dt>Sale Date</dt><dd>{day(till.today)}</dd></div>
            <div><dt>Invoice #</dt><dd>{till.nextReceipt}</dd></div>
            <div><dt>Discount</dt><dd><button type="button" disabled={!ready} onClick={() => setDialog('discount')}>{off}</button></dd></div>
          </dl>
          <button type="button" className="party" onClick={() => (c ? setMenu('clients') : setDialog('c-find'))}><span>Bill To</span><b>{c ? cart.billTo || addressOf(c) : 'CASH SALE'}</b>{c && (c.priceLevel ?? 1) > 1 && <small>Price level {c.priceLevel}</small>}</button>
          <button type="button" className="party" onClick={() => setDialog('c-ship')}><span>Ship To</span><b>{cart.shipTo || 'SAME'}</b></button>
        </div>

        <form className="entry" onSubmit={(e) => { e.preventDefault(); enter() }}>
          <label htmlFor="stock-code">SKU</label>
          <div className="search"><ScanBarcode size={22} aria-hidden /><input id="stock-code" ref={scan} data-scan="" className="input" placeholder="Scan a barcode, or type a SKU, name or EPC and press Enter" autoComplete="off" spellCheck={false} value={q} onChange={(e) => setQ(e.target.value)} onKeyDown={move} /></div>
          <Btn look="primary" type="submit" className="ok">OK</Btn>
          <Btn className="ok" icon={<Search size={18} />} onClick={() => find(q.trim())}>Find Item</Btn>
        </form>

        <div className="bill">
          <table><thead><tr><th>SKU</th><th>Description</th><th className="n">Quantity</th><th className="n">Price Each</th><th className="n">Line Total</th></tr></thead>
            <tbody>{s.shift && cart.lines.map((l, n) => <BillLine key={l.id} line={l} on={l === chosen} total={priced.lines[n]?.total ?? 0} discount={priced.lines[n]?.discount ?? 0} why={priced.lines[n]?.discountName ?? ''} onStep={step} onOpen={() => (l === chosen ? setEditing(l.id) : choose(l.id))} />)}</tbody></table>
          {!s.shift ? <Empty icon={<DoorClosed size={40} strokeWidth={1.4} />} action={<Btn look="primary" size="big" onClick={() => setDialog('shift')}>Open shift</Btn>}>The drawer is closed.<br />Open a shift to start selling.</Empty>
            : cart.lines.length === 0 && <Empty icon={<ShoppingBasket size={40} strokeWidth={1.4} />} action={s.readerLive && s.feed.length > 0 && !trouble && <AddLyingBtn />}>No items yet.<br />Scan one, or type its name and press Enter.</Empty>}
        </div>

        {left && <div className="tip-line warn" role="status"><Nfc size={18} aria-hidden /><span className="grow">{left}</span><Btn size="small" onClick={() => setDialog('tags')}>Show the tags</Btn></div>}
        {last && (last.message || offerAlong) && <div className="tip-line" role="status"><MessageSquareText size={18} aria-hidden /><span className="grow">{last.message || `${last.name} is usually sold with ${offerAlong!.name}.`}</span>{offerAlong && <Btn size="small" icon={<CirclePlus size={16} />} onClick={() => add(offerAlong)}>Add {offerAlong.name}, {money(offerAlong.price)}</Btn>}</div>}

        <div className="tally">
          <div><span>Subtotal</span><b>{money(priced.total - priced.tax)}</b>{priced.discount > 0 && <small>Saved {money(priced.discount)}</small>}</div>
          <div><span>Taxes</span><b>{money(priced.tax)}</b>{!!cart.noTax?.length && <small>Tax free customer</small>}{!cart.noTax?.length && store.pricesIncludeTax && priced.tax > 0 && <small>Inside the prices</small>}</div>
          <div className="total" aria-live="polite"><span>Total</span><b>{rs(priced.total, store.currency)}</b></div>
        </div>
      </main>

      <nav className={'fkeys ' + menu} aria-label={{ main: 'Till keys', clients: 'Clients', credits: 'Credits', drawer: 'Drawer', special: 'Special' }[menu]}>
        {keys.map((k) => <button key={menu + k.key} type="button" className={'fkey ' + (k.look ?? '')} disabled={k.off} aria-keyshortcuts={k.key} onMouseDown={(e) => e.preventDefault()} onClick={k.act}>
          <i aria-hidden>{k.icon}</i><span>{k.text}{!!k.badge && <em>{k.badge}</em>}</span><kbd>{k.key}</kbd></button>)}
      </nav>

      {dialog === 'find' && <FindItem first={look.text} onPick={pick} onClose={close} />}
      {weigh && <WeightDialog good={weigh.good} onClose={() => setWeigh(null)} onDone={(n) => { setWeigh(null); weigh.then(n) }} />}
      {line && till.good(line.variantId) && <LineDialog line={line} good={till.good(line.variantId)!} onClose={() => setEditing(null)} onPieces={() => { const good = till.good(line.variantId)!; setEditing(null); setChoosing({ title: `Which ${good.name}?`, good }) }} />}
      {choosing && <PiecesDialog {...choosing} onClose={() => setChoosing(null)} onPick={(epc) => { setChoosing(null); void tags([epc]) }} />}
      {instead && <Modal title="Not enough in stock" width={480} onClose={() => setInstead(null)} footer={<><Btn onClick={() => { setInstead(null); instead.anyway() }}>Sell {instead.good.name} anyway</Btn><Btn look="primary" data-first="" onClick={() => { setInstead(null); add(instead.other) }}>Sell {instead.other.name}</Btn></>}><p>{instead.why}</p><p style={{ marginTop: 8 }}><b>{instead.other.name}</b> can be sold instead, for {rs(instead.other.price)}.</p></Modal>}
      {dialog === 'pay' && <PayDialog onClose={close} onDone={(x) => { close(); setSold(x) }} />}
      {sold && <DoneDialog sale={sold} onPrint={() => printSale(sold)} onClose={() => setSold(null)} />}
      {dialog === 'me' && <ProfileDialog onClose={close} onLogOut={logOut} />}
      {dialog === 'out' && <LogOutDialog onClose={close} onCloseShift={() => setDialog('close')} onHold={() => setDialog('hold')} />}
      {dialog === 'c-find' && <FindCustomer onClose={close} onNew={() => setDialog('c-new')} />}
      {dialog === 'c-new' && <EditCustomer onClose={close} />}
      {dialog === 'c-edit' && c && <EditCustomer id={c.id} onClose={close} />}
      {dialog === 'c-ship' && <ShipToDialog onClose={close} />}
      {dialog === 'c-history' && c && <CustomerHistory customer={c} onClose={close} />}
      {dialog === 'orders' && <CustomerOrders chosen={chosen && till.good(chosen.variantId)} onClose={close} />}
      {dialog === 'tax' && <TaxDialog onClose={close} />}
      {(dialog === 'discount' || dialog === 'coupon') && <CartDiscountDialog coupon={dialog === 'coupon'} onClose={close} />}
      {dialog === 'hold' && <HoldDialog onClose={close} />}
      {dialog === 'held' && <HeldDialog onClose={close} />}
      {(dialog === 'receipts' || dialog === 'return' || dialog === 'receipt') && <ReceiptsDialog forReturn={dialog === 'return'} first={dialog === 'receipt' ? look.text : ''} onClose={close} onPrint={(x) => printSale(x, x.kind === 'sale')} />}
      {dialog === 'cash' && <DrawerDialog onClose={close} />}
      {dialog === 'close' && <CloseShiftDialog onClose={close} />}
      {dialog === 'shift' && <OpenShift onClose={close} />}
      {dialog === 'tags' && <TagsDialog onClose={close} />}
      {dialog === 'sync' && <SyncDialog onClose={close} />}
      {dialog === 'offers' && <OffersDialog onClose={close} />}
      {dialog === 'clear' && <Confirm title="Void this sale?" action="Void sale" onClose={close} onYes={async () => till.clear()}><p>Nothing has been paid yet. All {cart.lines.length} lines will be removed.</p></Confirm>}
      {ap.dialog}
      {paper}
    </div>
  )
}

function BillLine({ line: l, on, total, discount, why, onOpen, onStep }: { line: Line; on: boolean; total: number; discount: number; why: string; onOpen: () => void; onStep: (l: Line, g: Good, by: number) => void }) {
  const g = till.good(l.variantId)
  const whole = g && !g.byWeight && !g.serialized
  const level = g && !l.typed ? till.levelOf(g, l) : 1
  return (
    <tr key={l.at} className="new" aria-selected={on} onClick={onOpen}>
      <td className="mono">{g?.sku}</td>
      <td><b>{g?.name ?? 'No longer on sale'}</b>{g?.label && <span className="muted">, {g.label}</span>}
        {l.epcs.slice(0, 3).map((e) => <small key={e} className="mono">{till.serialOf(e) ? `Serial ${till.serialOf(e)}` : `EPC ${e}`}</small>)}
        {l.epcs.length > 3 && <small>and {l.epcs.length - 3} more EPCs</small>}
        {g && (g.serialized || till.tagged(g)) && l.epcs.length * 1000 < l.qty && <small className="todo">{g.serialized ? 'Serial number not chosen' : l.epcs.length ? `${showQty(l.qty - l.epcs.length * 1000)} without an EPC` : 'EPC not read yet'}</small>}
        {l.labelTotal !== undefined && <small>Price from the scale label</small>}
        {l.orderId && <small>From a customer order</small>}
        {discount > 0 && <small className="off">{why || 'Discount'} −{money(discount)}</small>}</td>
      <td className="n">{on && whole ? <span className="stepper" onClick={(e) => e.stopPropagation()}><button type="button" aria-label="One less" onClick={() => onStep(l, g, -1000)}><Minus size={15} /></button><b>{showQty(l.qty)}</b><button type="button" aria-label="One more" onClick={() => onStep(l, g, 1000)}><Plus size={15} /></button></span> : <>{showQty(l.qty)}{g?.byWeight && ` ${g.unit}`}</>}</td>
      <td className="n">{money(l.unitPrice)}{level > 1 && <small>Level {level}</small>}{!!g?.taxBp && !till.taxBp(l) && <small>No tax</small>}</td>
      <td className="n"><b>{money(total)}</b></td>
    </tr>
  )
}

function OpenShift({ onClose }: { onClose: () => void }) {
  const [cash, setCash] = useState<number | null>(null)
  return <FormModal title="Open shift" action="Open shift" look="primary" width={400} disabled={cash === null || cash < 0} onClose={onClose} save={() => till.openShift(cash!)}><Field label="Cash in the drawer now" help="Count it. It is the starting point for the count at closing."><MoneyBox autoFocus data-first value={cash} onChange={setCash} /></Field></FormModal>
}
