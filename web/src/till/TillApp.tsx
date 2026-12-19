import { useEffect, useRef, useState } from 'react'
import { ArrowLeft, ArrowLeftRight, ChevronRight, Clock, KeyRound, Monitor, Store as StoreIcon } from 'lucide-react'
import { api, ApiError, messageOf } from '../lib/api'
import { Door as Frame } from '../lib/door'
import { useNewVersion } from '../lib/offline'
import { Btn, Field, Notice, useToast } from '../lib/ui'
import { till, useTill, type TillChoice } from './engine'
import { Keypad, typeKey } from './dialogs'
import { Sell } from './Sell'

let started = false

export default function TillApp() {
  const s = useTill()
  const [checked, setChecked] = useState(false)
  const [at, setAt] = useState<'sign-in' | 'choose' | 'code'>('sign-in')
  const [chosen, setChosen] = useState<TillChoice | null>(null)
  useEffect(() => {
    if (started) return
    started = true
    void (async () => {
      await till.start()
      const st = await api<{ user: { id: string; fullName: string; staffCode: string; perms: string[]; kind: string } | null }>('/state').catch(() => null)
      if (st?.user?.kind === 'till') await till.resume(st.user)
      const already = sessionStorage.getItem(CHOSEN)
      sessionStorage.removeItem(CHOSEN)
      if (!already && till.state.tills.filter((t) => t.ready).length > 1) setAt('choose')
      setChecked(true)
    })()
    const beat = setInterval(() => void till.beat(), 12_000)
    const now = () => void till.beat()
    window.addEventListener('online', now)
    return () => { clearInterval(beat); window.removeEventListener('online', now); started = false }
  }, [])
  useEffect(() => { document.title = s.till && at === 'sign-in' ? `${s.till.name} | SMA Retail V2` : 'SMA Retail V2' }, [s.till, at])
  // With nobody signed in and nothing typed, a new version is simply opened. During a sale the top bar offers it.
  const newVersion = useNewVersion(), idle = checked && !s.user && at === 'sign-in'
  useEffect(() => { if (newVersion && idle && ![...document.querySelectorAll('input')].some((i) => i.value)) startAgain() }, [newVersion, idle])
  if (s.phase === 'duplicate') return <Door title="The till is already open"><p>It is open in another tab or window of this browser. Use that one, or close it and reload this page.</p></Door>
  if (s.phase === 'starting' || !checked) return <Door title="Starting the till"><div className="loading" /></Door>
  if (s.phase === 'ready' && s.user) return <Sell />
  if (at === 'code') return <Enrol chosen={chosen} onBack={() => setAt('choose')} />
  if (at === 'choose' || (s.phase === 'enrol' && s.tills.some((t) => t.ready))) return <Choose onSame={() => setAt('sign-in')} onCode={(t) => { setChosen(t); setAt('code') }} />
  return s.phase === 'enrol' ? <Enrol /> : <SignIn onChange={() => setAt('choose')} />
}

/** Set just before the page starts again for a till that was chosen, so it does not ask a second time. */
const CHOSEN = 'sma-till-chosen'
const startAgain = () => { sessionStorage.setItem(CHOSEN, '1'); location.reload() }

function Door({ title, every, children }: { title: string; every?: boolean; children: React.ReactNode }) {
  const { till: here, catalog } = useTill()
  const shown = every ? null : here
  return <Frame title={title} label={shown ? 'This till' : undefined} name={shown?.name ?? catalog?.settings.business} place={shown ? catalog?.store.name : catalog ? 'All stores' : undefined} zone={catalog?.store.timeZone}>{children}</Frame>
}

/** For a browser that opens more than one till: which store's till is it now? */
function Choose({ onSame, onCode }: { onSame: () => void; onCode: (t: TillChoice) => void }) {
  const { tills } = useTill()
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  useEffect(() => { void till.loadTills() }, [])
  const stores = [...new Map(tills.map((t) => [t.storeId, t.store]))]
  const open = async (t: TillChoice) => {
    setError('')
    if (!t.ready) { onCode(t); return }
    setBusy(true)
    try { if (await till.choose(t.id)) startAgain(); else onSame() } catch (e) { setError(messageOf(e)); setBusy(false) }
  }
  return (
    <Door title="Which till are you opening?" every>
      <p className="muted">Choose the store’s till. Then sign in as someone who works at that store.</p>
      {error && <Notice kind="bad">{error}</Notice>}
      <div className="pick">
        {stores.map(([id, name]) => (
          <section key={id} aria-label={name}>
            <h2><StoreIcon size={17} aria-hidden />{name}</h2>
            {tills.filter((t) => t.storeId === id).map((t) => (
              <button key={t.id} type="button" className={t.ready ? '' : 'shut'} disabled={busy} onClick={() => open(t)}>
                <i aria-hidden><Monitor size={20} /></i><span><b>{t.name}</b><small>{!t.ready ? 'Needs its set-up code the first time' : t.shiftOpen ? 'Shift is open' : 'Ready'}</small></span>{t.ready ? <ChevronRight size={20} aria-hidden /> : <KeyRound size={18} aria-hidden />}
              </button>
            ))}
          </section>
        ))}
      </div>
    </Door>
  )
}

/** Types a set-up code: in a new browser, or for a till this browser has not opened before. */
function Enrol({ chosen, onBack }: { chosen?: TillChoice | null; onBack?: () => void }) {
  const { waiting, phase } = useTill()
  const [code, setCode] = useState('')
  const [error, setError] = useState('')
  return (
    <Door title={chosen ? `Set up ${chosen.name}` : 'Set up this till'} every={!!chosen}>
      {phase === 'enrol' && waiting > 0 && <Notice kind="warn">{waiting} records made on this till are still waiting to be sent. Set it up again as the same till to send them.</Notice>}
      <p className="muted">{chosen ? `This browser has not opened ${chosen.name} before, so it needs a code once. ` : ''}An admin finds the code in the office: Admin, Tills, press the till, then “Set up”.</p>
      <form className="stack" onSubmit={(e) => e.preventDefault()}>
        <Field label="Set-up code"><input autoFocus data-first autoComplete="off" placeholder="XXXX-XXXX" value={code} onChange={(e) => setCode(e.target.value.toUpperCase())} style={{ fontSize: '1.4rem', letterSpacing: '.12em', textAlign: 'center' }} /></Field>
        {error && <Notice kind="bad">{error}</Notice>}
        <Btn look="primary" size="big" block type="submit" disabled={code.replace('-', '').trim().length !== 8} onClick={async () => { setError(''); try { if (await till.enrol(code)) startAgain() } catch (e) { setError(messageOf(e)) } }}>Set up till</Btn>
        {onBack && <Btn block icon={<ArrowLeft size={17} />} onClick={onBack}>Back to the tills</Btn>}
      </form>
    </Door>
  )
}

function SignIn({ onChange }: { onChange: () => void }) {
  const s = useTill()
  const say = useToast()
  const [code, setCode] = useState('')
  const [pin, setPin] = useState('')
  const [at, setAt] = useState<'code' | 'pin'>('code')
  const [error, setError] = useState('')
  const pinBox = useRef<HTMLInputElement>(null)
  const ready = code.length > 0 && pin.length >= 6
  const several = s.tills.length > 1
  const go = async () => {
    setError('')
    if (!ready) return
    try { await till.signIn(code, pin) } catch (e) { setError(messageOf(e) + (several && e instanceof ApiError && e.code === 'till.otherstore' ? ' Press “Change till” to open it.' : '')); setPin(''); pinBox.current?.focus() }
  }
  const clock = async () => {
    setError('')
    try { const r = await api<{ fullName: string; in: boolean }>('/till/clock', { body: { staffCode: code, pin } }); say(`${r.fullName} is clocked ${r.in ? 'in' : 'out'}`); setCode(''); setPin(''); setAt('code') } catch (e) { setError(messageOf(e)); setPin('') }
  }
  return (
    <Door title="Sign in to sell">
      {several && <p className="muted">For staff of {s.catalog?.store.name}.</p>}
      {!s.online && <Notice kind="warn">No connection. Anyone who used this till recently can still sign in and sell.</Notice>}
      {s.cart.lines.length > 0 && <Notice>There is an unfinished sale in the cart. It will still be there.</Notice>}
      <form className="stack" onSubmit={(e) => e.preventDefault()}>
        <div className="grid2">
          <Field label="Staff number"><input autoFocus data-first inputMode="numeric" autoComplete="off" maxLength={8} value={code} onFocus={() => setAt('code')} onChange={(e) => setCode(e.target.value.replace(/\D/g, ''))} onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); pinBox.current?.focus() } }} /></Field>
          <Field label="PIN"><input ref={pinBox} type="password" inputMode="numeric" autoComplete="off" maxLength={10} value={pin} onFocus={() => setAt('pin')} onChange={(e) => setPin(e.target.value.replace(/\D/g, ''))} /></Field>
        </div>
        <Keypad dot={false} onKey={(k) => (at === 'pin' ? setPin((p) => typeKey(p, k).slice(0, 10)) : setCode((p) => typeKey(p, k).slice(0, 8)))} />
        {error && <Notice kind="bad">{error}</Notice>}
        <Btn look="gold" size="big" block type="submit" disabled={!ready} onClick={go}>Sign in</Btn>
        <div className="row between"><Btn look="quiet" size="small" icon={<Clock size={16} />} disabled={!ready || !s.online} onClick={clock}>Clock in or out</Btn>{several && <Btn look="quiet" size="small" icon={<ArrowLeftRight size={16} />} onClick={onChange}>Change till</Btn>}</div>
      </form>
    </Door>
  )
}
