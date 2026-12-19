import { useState } from 'react'
import { api, messageOf } from './api'
import { Btn, Field, Notice } from './ui'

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
