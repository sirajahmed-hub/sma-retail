import { useCallback, useEffect, useState, type ReactNode } from 'react'
import { Link, NavLink, useNavigate, usePathname } from '../lib/nav'
import { Boxes, ChartColumn, Factory, FileText, HandCoins, House, Keyboard, KeyRound, Menu, Moon, Package, Receipt, RefreshCw, Settings, Store, Sun, Truck, UserRound, Users } from 'lucide-react'
import { api, messageOf, Offline } from '../lib/api'
import { Door as Frame } from '../lib/door'
import { turn } from '../lib/keys'
import { useScanner } from '../lib/scanner'
import { useNewVersion } from '../lib/offline'
import { setTheme, theme } from '../lib/theme'
import { Btn, Check, Field, Modal, Notice, PercentBox, useToast } from '../lib/ui'
import { SessionProvider, useSession, ZoneField, type AppState } from './session'
import { CheckStock } from './CheckStock'
import { Notices } from './Notices'
import { ChangePassword } from '../lib/account'
import { TwoFactorSetup } from './Account'

const Door = ({ title, sub, wide, children }: { title: string; sub?: string; wide?: boolean; children: ReactNode }) => <Frame title={title} name={sub || undefined} place={sub ? 'Back office' : undefined} wide={wide}>{children}</Frame>

export default function Office({ children }: { children: ReactNode }) {
  const [state, set] = useState<AppState | null>(null)
  const [error, setError] = useState('')
  const load = useCallback(async () => {
    try { set(await api<AppState>('/state')); setError('') } catch (e) { setError(e instanceof Offline ? 'The office needs a connection to the server. The till still works without one.' : messageOf(e)) }
  }, [])
  useEffect(() => { void load(); window.addEventListener('sma-signed-out', load); return () => window.removeEventListener('sma-signed-out', load) }, [load])
  const signOut = async () => { await api('/auth/signout', { method: 'POST' }); await load() }

  if (error && !state) return <Door title="No connection"><Notice kind="warn">{error}</Notice><Btn look="primary" onClick={load}>Try again</Btn></Door>
  if (!state) return <div className="loading" />
  if (state.setupNeeded) return <Setup onDone={load} />
  // Someone signed in at the till with a PIN has not signed in to the office.
  if (!state.user || state.user.kind !== 'office') return <SignIn business={state.business} onDone={load} />
  if (state.user.next === 'password') return <Door title="Choose your own password" sub={state.business}><p className="muted">The one you were given works only once.</p><ChangePassword onDone={load} /><Btn look="quiet" onClick={signOut}>Sign out</Btn></Door>
  if (state.user.next === '2fa') return <Door title="Turn on two-step sign-in" sub={state.business} wide><p className="muted">Your role can change important things, so it also needs a code from your phone.</p><TwoFactorSetup onDone={load} /><Btn look="quiet" onClick={signOut}>Sign out</Btn></Door>
  return <SessionProvider key={state.user.id} state={state} reload={load} signOut={signOut}><Shell>{children}</Shell></SessionProvider>
}

function SignIn({ business, onDone }: { business: string; onDone: () => Promise<void> }) {
  const [userName, setUserName] = useState('')
  const [password, setPassword] = useState('')
  const [code, setCode] = useState('')
  const [needCode, setNeedCode] = useState(false)
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  return (
    <Door title={needCode ? 'Enter your code' : 'Sign in to the office'} sub={business}>
      <form className="stack" onSubmit={async (e) => {
        e.preventDefault(); if (busy) return
        setBusy(true); setError('')
        try { const r = await api<{ needCode: boolean }>('/auth/signin', { body: { userName, password, code: code || null } }); if (r.needCode) setNeedCode(true); else await onDone() } catch (x) { setError(messageOf(x)) } finally { setBusy(false) }
      }}>
        {!needCode ? <>
          <Field label="User name"><input autoFocus data-first autoComplete="username" autoCapitalize="none" spellCheck={false} value={userName} onChange={(e) => setUserName(e.target.value)} /></Field>
          <Field label="Password"><input type="password" autoComplete="current-password" value={password} onChange={(e) => setPassword(e.target.value)} /></Field>
        </> : <Field label="Code from your phone" help="Lost your phone? Type one of your recovery codes."><input autoFocus data-first autoComplete="one-time-code" value={code} onChange={(e) => setCode(e.target.value)} style={{ fontSize: '1.4rem', letterSpacing: '.14em', textAlign: 'center' }} /></Field>}
        {error && <Notice kind="bad">{error}</Notice>}
        <Btn look="primary" size="big" block type="submit" busy={busy} disabled={!userName || !password || (needCode && !code)}>Sign in</Btn>
        {needCode && <Btn look="quiet" onClick={() => { setNeedCode(false); setCode(''); setError('') }}>Back</Btn>}
      </form>
    </Door>
  )
}

function Setup({ onDone }: { onDone: () => Promise<void> }) {
  const [f, set] = useState({ code: '', business: '', storeName: '', storeCode: '', timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone, taxName: 'GST', pricesIncludeTax: true, fullName: '', userName: '', password: '' })
  const [taxBp, setTaxBp] = useState<number | null>(null)
  const [again, setAgain] = useState('')
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const put = (p: Partial<typeof f>) => set({ ...f, ...p })
  return (
    <Door title="Set up your shop" wide>
      <form className="stack wide" onSubmit={async (e) => {
        e.preventDefault(); if (busy) return
        if (taxBp === null) { setError('Enter your sales tax rate. Type 0 if you do not charge tax.'); return }
        if (f.password !== again) { setError('The two passwords are not the same.'); return }
        setBusy(true); setError('')
        try { await api('/setup', { body: { ...f, taxBp } }); await onDone() } catch (x) { setError(messageOf(x)) } finally { setBusy(false) }
      }}>
        <Field label="Setup code" help="Shown in the server window, and saved in setup-code.txt in the server's shop-data folder. It proves you are the one who installed this."><input autoFocus data-first autoComplete="off" value={f.code} onChange={(e) => put({ code: e.target.value.toUpperCase() })} /></Field>
        <h2>Your shop</h2>
        <div className="grid2">
          <Field label="Business name"><input value={f.business} onChange={(e) => put({ business: e.target.value })} /></Field>
          <Field label="First store"><input placeholder="Main branch" value={f.storeName} onChange={(e) => put({ storeName: e.target.value })} /></Field>
          <Field label="Short store code" help="2 to 6 letters or digits. Printed on receipts."><input maxLength={6} placeholder="MAIN" value={f.storeCode} onChange={(e) => put({ storeCode: e.target.value.toUpperCase() })} /></Field>
          <ZoneField value={f.timeZone} onChange={(timeZone) => put({ timeZone })} />
        </div>
        <h2>Sales tax</h2>
        <div className="grid2">
          <Field label="Name"><input value={f.taxName} onChange={(e) => put({ taxName: e.target.value })} /></Field>
          <Field label="Rate (%)" help="Check the rate with your accountant."><PercentBox placeholder="Type 0 for none" value={taxBp} onChange={setTaxBp} /></Field>
        </div>
        <Check checked={f.pricesIncludeTax} onChange={(pricesIncludeTax) => put({ pricesIncludeTax })}>My shelf prices already include tax. This cannot change after the first sale.</Check>
        <h2>Your account</h2>
        <div className="grid2">
          <Field label="Your name"><input autoComplete="name" value={f.fullName} onChange={(e) => put({ fullName: e.target.value })} /></Field>
          <Field label="User name"><input autoComplete="username" autoCapitalize="none" value={f.userName} onChange={(e) => put({ userName: e.target.value })} /></Field>
          <Field label="Password" help="At least 12 characters. A few random words work well."><input type="password" autoComplete="new-password" value={f.password} onChange={(e) => put({ password: e.target.value })} /></Field>
          <Field label="Password again"><input type="password" autoComplete="new-password" value={again} onChange={(e) => setAgain(e.target.value)} /></Field>
        </div>
        {error && <Notice kind="bad">{error}</Notice>}
        <Btn look="primary" size="big" block type="submit" busy={busy}>Set up</Btn>
      </form>
    </Door>
  )
}

/** Keys for people who would rather not reach for the mouse. They press the same links, so a role sees only its own. */
function useKeys(help: () => void) {
  const say = useToast()
  useEffect(() => {
    const press = (e: KeyboardEvent) => {
      if (e.ctrlKey || e.metaKey || document.querySelector('dialog[open]')) return
      const typing = (e.target as HTMLElement).closest?.('input, textarea, select')
      if (e.key === 'F2' || (e.key === '/' && !typing && !e.altKey)) {
        e.preventDefault()
        const box = document.querySelector<HTMLInputElement>('.main .search input')
        if (box) { box.focus(); box.select() } else say('There is nothing to search on this page.')
        return
      }
      if (e.key === '?' && !typing) { e.preventDefault(); help(); return }
      const n = e.altKey && !e.shiftKey ? /^Digit([1-9])$/.exec(e.code)?.[1] : undefined
      if (n) { e.preventDefault(); document.querySelectorAll<HTMLElement>('.side a.page-link')[Number(n) - 1]?.click(); return }
      const way = turn(e)
      if (way) {
        e.preventDefault()
        // In a window like Inventory, the tabs of the window itself.
        const own = [...document.querySelectorAll<HTMLButtonElement>('.main .win-tabs button:not(:disabled)')], mine = own.findIndex((b) => b.getAttribute('aria-selected') === 'true')
        if (own.length) { own[(mine + way + own.length) % own.length].click(); return }
        // Goes by the address, not the highlight, which can be a moment behind when keys are pressed quickly.
        const tabs = [...document.querySelectorAll<HTMLAnchorElement>('.main .tabs a')]
        const here = tabs.filter((t) => (location.pathname + '/').startsWith(t.pathname + '/')).sort((a, b) => b.pathname.length - a.pathname.length)[0]
        const at = here ? tabs.indexOf(here) : way > 0 ? -1 : 0
        if (tabs.length) tabs[(at + way + tabs.length) % tabs.length].click()
      }
    }
    window.addEventListener('keydown', press)
    return () => window.removeEventListener('keydown', press)
  }, [help, say])
}

function KeysHelp({ pages, onClose }: { pages: string[]; onClose: () => void }) {
  const rows: [string[], string][] = [[['F2'], 'Search on this page. The / key does the same.'], [['Alt', '<'], 'Tab before'], [['Alt', '>'], 'Next tab'], ...pages.slice(0, 9).map((p, i): [string[], string] => [['Alt', String(i + 1)], p]), [['Esc'], 'Close a window'], [['?'], 'Show this list']]
  return <Modal title="Keyboard shortcuts" width={440} onClose={onClose} footer={<Btn look="primary" onClick={onClose}>Close</Btn>}><dl className="keys">{rows.map(([keys, what]) => <div key={what}><dt>{keys.map((k) => <kbd key={k}>{k}</kbd>)}</dt><dd>{what}</dd></div>)}</dl></Modal>
}

function Shell({ children }: { children: ReactNode }) {
  const { me, business, demo, stores, store, setStore, can, signOut } = useSession()
  const [open, setOpen] = useState(false)
  const [look, setLook] = useState(theme)
  const [keys, setKeys] = useState(false)
  const go = useNavigate()
  useKeys(useCallback(() => setKeys(true), []))
  // Scan an item on any page of the office, and what there is to know about it comes up.
  const [item, setItem] = useState('')
  const mayLook = can('products', 'stock', 'purchasing', 'rfid', 'reports')
  useScanner(useCallback((code: string) => { if (mayLook) setItem(code) }, [mayLook]))
  const pathname = usePathname()
  useEffect(() => setOpen(false), [pathname])
  const newVersion = useNewVersion()
  const links: [string, string, ReactNode, boolean][] = [
    ['/', 'Home', <House size={19} />, true],
    ['/products', 'Inventory', <Package size={19} />, can('products', 'stock', 'purchasing')],
    ['/customers', 'Clients', <Users size={19} />, can('customers', 'money')],
    ['/suppliers', 'Suppliers', <Factory size={19} />, can('purchasing', 'money')],
    ['/buying', 'Orders', <Truck size={19} />, can('purchasing')],
    ['/invoices', 'Invoices', <FileText size={19} />, can('customers', 'money')],
    ['/stock', 'Stock', <Boxes size={19} />, can('stock', 'rfid')],
    ['/sales', 'Sales', <Receipt size={19} />, can('reports', 'review')],
    ['/money', 'Money', <HandCoins size={19} />, can('money')],
    ['/reports', 'Reports', <ChartColumn size={19} />, can('reports', 'cost')],
    ['/admin', 'Admin', <Settings size={19} />, can('staff', 'settings', 'audit', 'backup')],
  ]
  const mine = links.filter((l) => l[3])
  const addStore = can('settings') && !me.storeId
  return (
    <div className="office">
      <nav className={'side' + (open ? ' open' : '')} aria-label="Main">
        <div className="brand"><img src="/icon.svg" alt="" /><span>{business}<small>SMA Retail V2</small></span></div>
        {mine.map(([to, text, icon], i) => <NavLink key={to} to={to} end={to === '/'} className="page-link" title={i < 9 ? `Alt+${i + 1}` : undefined} aria-keyshortcuts={i < 9 ? `Alt+${i + 1}` : undefined}>{icon}{text}</NavLink>)}
        {newVersion && <button type="button" className="bar-btn fresh" title="Reloads this page. Save what you are typing first." onClick={() => location.reload()}><RefreshCw size={17} />New version: update</button>}
        <div className="who stack tight">
          <NavLink to="/account" title="My account: your details, password and PIN"><UserRound size={19} /><span style={{ lineHeight: 1.2 }}>{me.fullName}<br /><span className="small" style={{ color: 'var(--frame-ink-2)' }}>{me.role}</span></span></NavLink>
          <button type="button" className="bar-btn" style={{ margin: '0 4px' }} onClick={() => { setOpen(false); go('/account') }}><KeyRound size={17} />Change password</button>
          <div className="row" style={{ padding: '0 4px 4px' }}>
            <button type="button" className="bar-btn grow" onClick={signOut}>Log out</button>
            <button type="button" className="bar-btn hide-m" aria-label="Keyboard shortcuts" title="Keyboard shortcuts (?)" onClick={() => setKeys(true)}><Keyboard size={17} /></button>
            <button type="button" className="bar-btn" aria-label={look === 'dark' ? 'Use light colours' : 'Use dark colours'} title={look === 'dark' ? 'Use light colours' : 'Use dark colours'} onClick={() => { setTheme(look === 'dark' ? 'light' : 'dark'); setLook(theme()) }}>{look === 'dark' ? <Sun size={17} /> : <Moon size={17} />}</button>
          </div>
        </div>
      </nav>
      <div style={{ display: 'contents' }}>
        <div className="menu-btn"><button type="button" className="bar-btn" aria-label="Menu" onClick={() => setOpen(true)}><Menu size={19} /></button><b>{business}</b></div>
        {open && <div style={{ position: 'fixed', inset: 0, zIndex: 19 }} onClick={() => setOpen(false)} />}
        <main className="main">
          <div className="row wrap no-print" style={{ maxWidth: 1240, margin: '0 auto', padding: '14px 28px 0', marginBottom: -8 }}>
            {stores.length > 1 && <><label htmlFor="store" className="label">Showing</label><select id="store" className="input" style={{ width: 'auto', minHeight: 36, padding: '4px 10px' }} value={store} onChange={(e) => setStore(e.target.value)}><option value="">All stores</option>{stores.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}</select></>}
            {addStore && <Link to="/admin/stores?add=1" className="btn small"><Store size={16} />Add a store</Link>}
            {demo && <span className="tag warn">Demo data. Do not use for a real shop.</span>}
            <span className="grow" /><Notices />
          </div>
          {children}
          {item && <CheckStock code={item} onClose={() => setItem('')} />}
          {keys && <KeysHelp pages={mine.map((l) => l[1])} onClose={() => setKeys(false)} />}
        </main>
      </div>
    </div>
  )
}
