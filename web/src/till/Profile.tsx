import { useState } from 'react'
import { LogOut } from 'lucide-react'
import { ChangePassword, ProfileForm, type Profile } from '../lib/account'
import { messageOf, useApi } from '../lib/api'
import { Btn, Field, Modal, Notice, Seg, useToast } from '../lib/ui'
import { setTheme, theme, type Theme } from '../lib/theme'
import { till, useTill } from './engine'

/** Permissions used only at the till. Anyone with another one also signs in to the office with a password. */
const TILL = ['sell', 'discount', 'price', 'return', 'void', 'oversell', 'drawer']
export const usesOffice = (perms: string[]) => perms.some((p) => !TILL.includes(p))

export function ProfileDialog({ onClose, onLogOut }: { onClose: () => void; onLogOut: () => void }) {
  const { user: u, till: here, catalog } = useTill()
  const say = useToast()
  const [look, setLook] = useState<Theme>(theme)
  const [tab, setTab] = useState<'details' | 'pin' | 'password'>('details')
  const { data, error, reload } = useApi<{ user: (Profile & { userName: string; role: string; kind: string }) | null }>(u?.offline ? null : '/state')
  if (!u) return null
  const me = data?.user?.kind === 'till' ? data.user : null
  const office = u.perms.some((p) => !TILL.includes(p))
  return (
    <Modal title="My profile" width={470} onClose={onClose} footer={<><Btn icon={<LogOut size={17} />} onClick={onLogOut}>Log out</Btn><Btn look="primary" onClick={onClose}>Done</Btn></>}>
      <div className="stack">
        <div className="row" style={{ gap: 14 }}><span className="avatar" aria-hidden>{u.fullName.split(' ').map((w) => w[0]).slice(0, 2).join('').toUpperCase()}</span>
          <div><div className="strong" style={{ fontSize: '1.1rem' }}>{u.fullName}</div><div className="small muted">{me && `${me.role}. `}Staff number {u.staffCode}</div></div></div>
        {u.offline ? <Notice kind="warn">You signed in without a connection. To change your details or PIN, log out and sign in again when it is online.</Notice>
          : !me ? (error ? <Notice kind="warn">{error}</Notice> : <div className="loading" />) : <>
            <Seg label="Profile" value={tab} onChange={setTab} options={[['details', 'Details'], ['pin', 'Till PIN'], ...(office ? [['password', 'Office password'] as ['password', string]] : [])]} />
            {tab === 'details' && <ProfileForm key={me.fullName + me.phone} value={me} save={async (p) => { await till.saveProfile(p); say('Details saved'); reload() }} />}
            {tab === 'pin' && <ChangePin />}
            {tab === 'password' && <><p className="muted">For signing in to the office as {me.userName}.</p><ChangePassword onDone={() => say('Password changed. Other devices were signed out.')} /></>}
          </>}
        <div className="row between" style={{ borderTop: '1px solid var(--line-soft)', paddingTop: 14 }}><span className="label">This till</span><span><b>{here?.name}</b>, {catalog?.store.name}</span></div>
        <div className="row between" style={{ borderTop: '1px solid var(--line-soft)', paddingTop: 14 }}><span className="label">Colours on this till</span><Seg label="Colours on this till" value={look} onChange={(t) => { setTheme(t); setLook(t) }} options={[['light', 'Light'], ['dark', 'Dark']]} /></div>
      </div>
    </Modal>
  )
}

function ChangePin() {
  const [f, set] = useState({ current: '', next: '', again: '' })
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const say = useToast()
  const box = (key: keyof typeof f) => <input type="password" inputMode="numeric" autoComplete="off" maxLength={10} value={f[key]} onChange={(e) => set({ ...f, [key]: e.target.value.replace(/\D/g, '') })} />
  return (
    <form className="stack" onSubmit={async (e) => {
      e.preventDefault()
      if (f.next !== f.again) { setError('The two new PINs are not the same.'); return }
      setBusy(true); setError('')
      try { await till.changePin(f.current, f.next); set({ current: '', next: '', again: '' }); say('PIN changed. Use the new one from now on.') } catch (x) { setError(messageOf(x)) } finally { setBusy(false) }
    }}>
      <Field label="Current PIN">{box('current')}</Field>
      <Field label="New PIN" help="6 to 10 digits. Not 123456 or the same digit again and again.">{box('next')}</Field>
      <Field label="New PIN again">{box('again')}</Field>
      {error && <Notice kind="bad">{error}</Notice>}
      <div><Btn look="primary" type="submit" busy={busy} disabled={f.current.length < 6 || f.next.length < 6 || f.again.length < 6}>Change PIN</Btn></div>
    </form>
  )
}
