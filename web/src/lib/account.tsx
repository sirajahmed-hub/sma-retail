import { useState } from 'react'
import { Eye, EyeOff } from 'lucide-react'
import { api, messageOf } from './api'
import { Btn, Check, Field, Notice } from './ui'

/** Permissions used only at the till. Anyone with another one also signs in to the office with a password. */
const TILL = ['sell', 'discount', 'price', 'return', 'void', 'oversell', 'drawer']
export const usesOffice = (perms: string[]) => perms.some((p) => !TILL.includes(p))
export const usesTill = (perms: string[]) => perms.some((p) => TILL.includes(p))

/** What a person may change about themselves. Used in the office and at the till. */
export type Profile = { fullName: string; phone: string }

export function ProfileForm({ value, save }: { value: Profile; save: (p: Profile) => Promise<unknown> }) {
  const [fullName, setName] = useState(value.fullName)
  const [phone, setPhone] = useState(value.phone)
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  return (
    <form className="stack" onSubmit={async (e) => {
      e.preventDefault()
      setBusy(true); setError('')
      try { await save({ fullName, phone }) } catch (x) { setError(messageOf(x)) } finally { setBusy(false) }
    }}>
      <Field label="Your name" help="Printed on receipts and kept in the records."><input autoComplete="name" maxLength={120} value={fullName} onChange={(e) => setName(e.target.value)} /></Field>
      <Field label="Phone"><input type="tel" autoComplete="tel" maxLength={40} value={phone} onChange={(e) => setPhone(e.target.value)} /></Field>
      {error && <Notice kind="bad">{error}</Notice>}
      <div><Btn look="primary" type="submit" busy={busy} disabled={!fullName.trim() || (fullName.trim() === value.fullName && phone.trim() === value.phone)}>Save details</Btn></div>
    </form>
  )
}

/** A password that is easy to read out: four groups of four, without letters that look alike. */
export const makePassword = () => [...crypto.getRandomValues(new Uint8Array(16))].map((n, i) => (i && i % 4 === 0 ? '-' : '') + 'abcdefghijkmnpqrstuvwxyz23456789'[n % 32]).join('')

type Hidden = { value: string; onChange: (v: string) => void; show: boolean; onShow: (on: boolean) => void; first?: boolean }
function Secret({ value, onChange, show, onShow, first, digits }: Hidden & { digits?: boolean }) {
  return <span className="secret"><input type={show ? 'text' : 'password'} inputMode={digits ? 'numeric' : undefined} autoComplete="new-password" autoCapitalize="none" spellCheck={false} autoFocus={first} data-first={first ? '' : undefined} maxLength={digits ? 10 : 200} value={value} onChange={(e) => onChange(digits ? e.target.value.replace(/\D/g, '') : e.target.value)} />
    <button type="button" aria-label={show ? 'Hide' : 'Show'} title={show ? 'Hide' : 'Show'} onClick={() => onShow(!show)}>{show ? <EyeOff size={18} /> : <Eye size={18} />}</button></span>
}

/** A password for someone else. It has to be told to them, so it can be shown. */
export function GivePassword({ value, onChange, keep, onKeep, first }: { value: string; onChange: (v: string) => void; keep: boolean; onKeep: (v: boolean) => void; first?: boolean }) {
  const [show, setShow] = useState(false)
  return <>
    <Field label="Password for the office" help="At least 12 characters. A few random words work well."><Secret value={value} onChange={onChange} show={show} onShow={setShow} first={first} /></Field>
    <div><Btn size="small" onClick={() => { onChange(makePassword()); setShow(true) }}>Make one for me</Btn></div>
    <Check checked={!keep} onChange={(on) => onKeep(!on)}>They choose their own password the first time they sign in with this one.</Check>
  </>
}
export function GivePin({ value, onChange, first, label = 'Till PIN', help = '6 to 10 digits, not 123456. They can change it at the till.' }: { value: string; onChange: (v: string) => void; first?: boolean; label?: string; help?: string }) {
  const [show, setShow] = useState(false)
  return <Field label={label} help={help}><Secret digits value={value} onChange={onChange} show={show} onShow={setShow} first={first} /></Field>
}

export function ChangePassword({ onDone }: { onDone: () => unknown }) {
  const [current, setCurrent] = useState('')
  const [next, setNext] = useState('')
  const [again, setAgain] = useState('')
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  return (
    <form className="stack" onSubmit={async (e) => {
      e.preventDefault()
      if (next !== again) { setError('The two new passwords are not the same.'); return }
      setBusy(true); setError('')
      try { await api('/auth/password', { body: { current, next } }); setCurrent(''); setNext(''); setAgain(''); await onDone() } catch (x) { setError(messageOf(x)) } finally { setBusy(false) }
    }}>
      <Field label="Current password"><input type="password" autoComplete="current-password" value={current} onChange={(e) => setCurrent(e.target.value)} /></Field>
      <Field label="New password" help="At least 12 characters. A few random words work well."><input type="password" autoComplete="new-password" value={next} onChange={(e) => setNext(e.target.value)} /></Field>
      <Field label="New password again"><input type="password" autoComplete="new-password" value={again} onChange={(e) => setAgain(e.target.value)} /></Field>
      {error && <Notice kind="bad">{error}</Notice>}
      <div><Btn look="primary" type="submit" busy={busy} disabled={!current || !next || !again}>Change password</Btn></div>
    </form>
  )
}
