import { useMemo, useState } from 'react'
import qrcode from 'qrcode-generator'
import { Copy, KeyRound, ShieldCheck, ShieldOff } from 'lucide-react'
import { ChangePassword, ProfileForm, type Profile } from '../lib/account'
import { api, messageOf } from '../lib/api'
import { Btn, Field, FormModal, Notice, Tag, useToast } from '../lib/ui'
import { useSession } from './session'

function Qr({ text }: { text: string }) {
  const { d, n } = useMemo(() => {
    const q = qrcode(0, 'M'); q.addData(text); q.make()
    const n = q.getModuleCount()
    let d = ''
    for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) if (q.isDark(y, x)) d += `M${x} ${y}h1v1h-1z`
    return { d, n }
  }, [text])
  return <svg viewBox={`-3 -3 ${n + 6} ${n + 6}`} width={190} height={190} role="img" aria-label="QR code for your authenticator app" shapeRendering="crispEdges" style={{ background: '#fff', borderRadius: 12, flex: 'none' }}><path d={d} fill="#000" /></svg>
}

export function TwoFactorSetup({ onDone }: { onDone: () => unknown }) {
  const say = useToast()
  const [password, setPassword] = useState('')
  const [start, setStart] = useState<{ secret: string; link: string } | null>(null)
  const [code, setCode] = useState('')
  const [codes, setCodes] = useState<string[] | null>(null)
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const run = async (work: () => Promise<void>) => { setBusy(true); setError(''); try { await work() } catch (e) { setError(messageOf(e)) } finally { setBusy(false) } }
  if (codes) return (
    <div className="stack">
      <Notice kind="good">Two-step sign-in is on.</Notice>
      <p>Keep these recovery codes somewhere safe, away from this computer. Each one works once if you lose your phone. They are not shown again.</p>
      <div className="grid3 mono" style={{ fontSize: '1rem' }}>{codes.map((c) => <span key={c}>{c}</span>)}</div>
      <div className="row"><Btn icon={<Copy size={17} />} onClick={async () => { await navigator.clipboard.writeText(codes.join('\n')); say('Copied') }}>Copy</Btn><Btn look="primary" onClick={() => onDone()}>I have saved them</Btn></div>
    </div>
  )
  if (!start) return (
    <form className="stack" onSubmit={(e) => { e.preventDefault(); void run(async () => setStart(await api('/auth/2fa/start', { body: { password } }))) }}>
      <Field label="Your password"><input type="password" autoComplete="current-password" autoFocus data-first value={password} onChange={(e) => setPassword(e.target.value)} /></Field>
      {error && <Notice kind="bad">{error}</Notice>}
      <div><Btn look="primary" type="submit" busy={busy} disabled={!password}>Continue</Btn></div>
    </form>
  )
  return (
    <form className="stack" onSubmit={(e) => { e.preventDefault(); void run(async () => setCodes((await api<{ recoveryCodes: string[] }>('/auth/2fa/finish', { body: { code } })).recoveryCodes)) }}>
      <div className="row wrap top" style={{ gap: 20 }}>
        <Qr text={start.link} />
        <div className="stack grow" style={{ minWidth: 220 }}>
          <p>Scan this with an authenticator app on your phone, such as Google Authenticator or Microsoft Authenticator.</p>
          <p className="small muted">Cannot scan? Type this key into the app:<br /><span className="mono">{start.secret.match(/.{1,4}/g)!.join(' ')}</span></p>
          <Field label="The 6-digit code it shows"><input autoFocus data-first inputMode="numeric" autoComplete="one-time-code" maxLength={6} value={code} onChange={(e) => setCode(e.target.value.replace(/\D/g, ''))} style={{ fontSize: '1.3rem', letterSpacing: '.18em' }} /></Field>
        </div>
      </div>
      {error && <Notice kind="bad">{error}</Notice>}
      <div><Btn look="primary" type="submit" busy={busy} disabled={code.length !== 6}>Turn on</Btn></div>
    </form>
  )
}

export default function Account() {
  const { me, reload } = useSession()
  const say = useToast()
  const [pin, setPin] = useState(false)
  const [off, setOff] = useState(false)
  const [on, setOn] = useState(false)
  return (
    <div className="page">
      <div className="page-head"><div><h1>My account</h1><p>{me.fullName}, {me.role}. Staff number {me.staffCode}.</p></div></div>
      <div className="split">
        <div className="stack wide">
          <section className="card"><header><h2>Your details</h2></header><div className="body stack"><ProfileForm key={me.fullName + me.phone} value={me} save={async (p) => { await api<Profile>('/auth/profile', { method: 'PUT', body: p }); say('Details saved'); await reload() }} /><p className="small muted">User name: {me.userName}. Ask whoever manages staff to change it, your role or your store.</p></div></section>
          <section className="card"><header><h2>Password</h2></header><div className="body"><ChangePassword onDone={() => say('Password changed. Other devices were signed out.')} /></div></section>
        </div>
        <div className="stack wide">
          <section className="card"><header><h2>Two-step sign-in</h2>{me.totpEnabled ? <Tag kind="good" icon={<ShieldCheck />}>On</Tag> : <Tag kind="warn" icon={<ShieldOff />}>Off</Tag>}</header>
            <div className="body stack">{me.totpEnabled ? <><p className="muted">You type a code from your phone when you sign in to the office.</p><div><Btn onClick={() => setOff(true)}>Turn off</Btn></div></>
              : on ? <TwoFactorSetup onDone={async () => { setOn(false); await reload() }} /> : <><p className="muted">A stolen password alone will not be enough to get in.</p><div><Btn look="primary" onClick={() => setOn(true)}>Turn on</Btn></div></>}</div></section>
          <section className="card"><header><h2>Till PIN</h2>{!me.hasPin && <Tag>Not set</Tag>}</header>
            <div className="body stack"><p className="muted">You sign in at the till with staff number {me.staffCode} and this PIN.</p><div><Btn icon={<KeyRound size={17} />} onClick={() => setPin(true)}>{me.hasPin ? 'Change PIN' : 'Set PIN'}</Btn></div></div></section>
        </div>
      </div>
      {pin && <PinDialog onClose={() => setPin(false)} onDone={reload} />}
      {off && <OffDialog onClose={() => setOff(false)} onDone={reload} />}
    </div>
  )
}

function PinDialog({ onClose, onDone }: { onClose: () => void; onDone: () => unknown }) {
  const [pin, setPin] = useState('')
  const [password, setPassword] = useState('')
  const say = useToast()
  return (
    <FormModal title="Till PIN" width={400} onClose={onClose} disabled={pin.length < 6 || !password} save={async () => { await api('/auth/pin', { body: { pin, password } }); say('PIN saved'); await onDone() }}>
      <Field label="New PIN" help="6 to 10 digits. Not 123456 or a date."><input type="password" inputMode="numeric" autoComplete="off" autoFocus data-first maxLength={10} value={pin} onChange={(e) => setPin(e.target.value.replace(/\D/g, ''))} /></Field>
      <Field label="Your password"><input type="password" autoComplete="current-password" value={password} onChange={(e) => setPassword(e.target.value)} /></Field>
    </FormModal>
  )
}
function OffDialog({ onClose, onDone }: { onClose: () => void; onDone: () => unknown }) {
  const [password, setPassword] = useState('')
  return (
    <FormModal title="Turn off two-step sign-in" action="Turn off" look="danger" width={420} onClose={onClose} disabled={!password} save={async () => { await api('/auth/2fa/off', { body: { password } }); await onDone() }}>
      <p>Anyone with your password could then sign in as you.</p>
      <Field label="Your password"><input type="password" autoComplete="current-password" autoFocus data-first value={password} onChange={(e) => setPassword(e.target.value)} /></Field>
    </FormModal>
  )
}
