import { useEffect, useRef, useState, type InputHTMLAttributes, type Ref } from 'react'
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

/** A box for a password or a PIN ("digits"), with an eye to see what was typed. */
export function Secret({ value, onChange, digits, ...rest }: { value: string; onChange: (v: string) => void; digits?: boolean; ref?: Ref<HTMLInputElement> } & Omit<InputHTMLAttributes<HTMLInputElement>, 'value' | 'onChange' | 'type'>) {
  const [show, setShow] = useState(false)
  const box = useRef<HTMLSpanElement>(null)
  // Hidden again when it is sent, so the browser never takes it for ordinary text and offers it to the next person.
  useEffect(() => {
    const form = box.current?.closest('form'), hide = () => setShow(false)
    form?.addEventListener('submit', hide, true)
    return () => form?.removeEventListener('submit', hide, true)
  }, [])
  return <span className="secret" ref={box}><input autoCapitalize="none" spellCheck={false} maxLength={digits ? 10 : 200} {...rest} type={show ? 'text' : 'password'} inputMode={digits ? 'numeric' : undefined} value={value} onChange={(e) => onChange(digits ? e.target.value.replace(/\D/g, '') : e.target.value)} />
    <button type="button" aria-label={show ? 'Hide' : 'Show'} title={show ? 'Hide' : 'Show'} onMouseDown={(e) => e.preventDefault()} onClick={() => setShow(!show)}>{show ? <EyeOff size={18} /> : <Eye size={18} />}</button></span>
}

/** A password for someone else. It has to be told to them, so it can be shown. */
export function GivePassword({ value, onChange, keep, onKeep, first }: { value: string; onChange: (v: string) => void; keep: boolean; onKeep: (v: boolean) => void; first?: boolean }) {
  return <>
    <Field label="Password for the office" help="At least 12 characters. A few random words work well."><Secret autoComplete="new-password" autoFocus={first} data-first={first ? '' : undefined} value={value} onChange={onChange} /></Field>
    <Check checked={!keep} onChange={(on) => onKeep(!on)}>They choose their own password the first time they sign in with this one.</Check>
  </>
}
export function GivePin({ value, onChange, first, label = 'Till PIN', help = '6 to 10 digits, not 123456. They can change it at the till.' }: { value: string; onChange: (v: string) => void; first?: boolean; label?: string; help?: string }) {
  return <Field label={label} help={help}><Secret digits autoComplete="new-password" autoFocus={first} data-first={first ? '' : undefined} value={value} onChange={onChange} /></Field>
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
      <Field label="Current password"><Secret autoComplete="current-password" value={current} onChange={setCurrent} /></Field>
      <Field label="New password" help="At least 12 characters. A few random words work well."><Secret autoComplete="new-password" value={next} onChange={setNext} /></Field>
      <Field label="New password again"><Secret autoComplete="new-password" value={again} onChange={setAgain} /></Field>
      {error && <Notice kind="bad">{error}</Notice>}
      <div><Btn look="primary" type="submit" busy={busy} disabled={!current || !next || !again}>Change password</Btn></div>
    </form>
  )
}
