'use client'
import { useState } from 'react'
import { KeyRound, LockKeyhole, Plus, ShieldCheck, Smartphone, Trash2, UserRoundCheck, UserRoundX } from 'lucide-react'
import { GivePassword, GivePin, usesOffice, usesTill } from '../lib/account'
import { api, query, useApi } from '../lib/api'
import { ago, count, dateTime } from '../lib/format'
import { useNavigate } from '../lib/nav'
import { Btn, Confirm, Field, FormModal, Modal, PAGE, Pager, SearchBox, Table, Tag, useToast, useTry } from '../lib/ui'
import type { RoleData } from './Admin'
import { useSession } from './session'

type User = { id: string; userName: string; fullName: string; phone: string; staffCode: string; roleId: string; role: string; storeId: string | null; active: boolean; totpEnabled: boolean; hasPin: boolean; lastSignInAt: string | null; lockedUntil: string | null }

/** Everyone who can sign in: at a till, in the office, or both. */
export default function Users() {
  const { stores, me, can } = useSession()
  const [q, setQ] = useState('')
  const [page, setPage] = useState(0)
  const { data, loading, error, reload } = useApi<{ total: number; rows: User[]; cashiers: number; most: number }>('/admin/users' + query({ q, page, size: PAGE }))
  const { data: roles } = useApi<RoleData>('/admin/roles')
  const [limit, setLimit] = useState<string | null>(null)
  const [open, setOpen] = useState<User | null>(null)
  const [edit, setEdit] = useState<Partial<User> | null>(null)
  const [give, setGive] = useState({ pin: '', password: '', keep: false }) // what someone new signs in with
  const [added, setAdded] = useState<{ who: string; userName: string; code: string; pin: boolean; password: boolean; keep: boolean } | null>(null)
  const [fresh, setFresh] = useState<{ user: User; what: 'pin' | 'password' } | null>(null)
  const [leaving, setLeaving] = useState<{ user: User; how: 'disable' | 'remove' } | null>(null)
  const go = useNavigate()
  const run = useTry()
  const say = useToast()
  const perms = (roleId?: string) => roles?.roles.find((r) => r.id === roleId)?.permissions ?? []
  const add = () => { setGive({ pin: '', password: '', keep: false }); setEdit({ userName: '', fullName: '', roleId: roles?.roles.find((r) => r.name === 'Cashier')?.id, storeId: me.storeId ?? stores[0]?.id, active: true }) }
  // Whoever only sells signs in with a PIN, and everyone else in the office with a password.
  const [asksPin, asksPassword] = [usesTill(perms(edit?.roleId)), usesOffice(perms(edit?.roleId))]
  const missing = !edit?.fullName?.trim() ? 'Type the full name' : !edit.userName?.trim() ? 'Type a user name' : !edit.roleId ? 'Choose a role' : edit.id ? undefined
    : asksPassword && give.password.length < 12 ? 'Give a password of 12 characters or more' : asksPin && (give.pin.length < 6 && (give.pin !== '' || !asksPassword)) ? 'Give a PIN of 6 digits or more' : undefined
  const locked = (u: User) => !!u.lockedUntil && new Date(u.lockedUntil) > new Date()
  const allow = (u: User) => run(async () => { await api(`/admin/users/${u.id}/active`, { body: { active: true } }); reload() }, `${u.fullName} can sign in again`)
  return (
    <div className="page">
      <div className="page-head"><div><h1>Users</h1><p>Give each person their own account, so the records show who did what.</p></div><Btn look="primary" icon={<Plus size={18} />} disabled={!roles} onClick={add}>Add user</Btn></div>
      <div className="row between wrap"><div className="filters grow"><SearchBox value={q} onChange={(v) => { setQ(v); setPage(0) }} placeholder="Name, staff number, phone or role" /></div>
        {data && <span className="row wrap"><span><b className="num">{count(data.cashiers)}</b> of <b className="num">{count(data.most)}</b> cashiers</span>{can('settings') && !me.storeId && <Btn size="small" onClick={() => setLimit(String(data.most))}>Change the limit</Btn>}</span>}</div>
      <section className="card staff-list"><Table rows={data?.rows} loading={loading} error={error} rowKey={(u) => u.id} onRow={setOpen} off={(u) => !u.active} empty={q ? 'Nobody matches that.' : 'No users yet.'} cols={[
        { head: 'Name', cell: (u) => <><span className="strong">{u.fullName}</span><div className="sub">{[u.userName, u.phone].filter(Boolean).join(', ')}</div></> }, { head: 'Role', cell: (u) => <>{u.role}{stores.length > 1 && <div className="sub">{stores.find((s) => s.id === u.storeId)?.name ?? 'All stores'}</div>}</> }, { head: 'Staff no.', cell: (u) => u.staffCode }, { head: 'Last sign-in', cell: (u) => ago(u.lastSignInAt) },
        { head: 'State', cell: (u) => <span className="row wrap" style={{ gap: 5 }}>{u.active ? <Tag kind="good">Active</Tag> : <Tag>Disabled</Tag>}{locked(u) && <Tag kind="bad" icon={<LockKeyhole />}>Locked</Tag>}{u.totpEnabled && <Tag icon={<ShieldCheck />}>Two-step</Tag>}{!u.hasPin && u.active && usesTill(perms(u.roleId)) && <Tag kind="warn">No till PIN</Tag>}</span> },
        { head: '', cell: (u) => <span className="row-acts"><Btn size="small" onClick={() => setEdit(u)}>Edit</Btn>
          {u.active && (u.id === me.id ? <Btn size="small" onClick={() => go('/account')}>Change password</Btn> : usesOffice(perms(u.roleId)) ? <Btn size="small" onClick={() => setFresh({ user: u, what: 'password' })}>Change password</Btn> : <Btn size="small" onClick={() => setFresh({ user: u, what: 'pin' })}>{u.hasPin ? 'Change PIN' : 'Set a PIN'}</Btn>)}
          {u.id !== me.id && (u.active ? <Btn size="small" onClick={() => setLeaving({ user: u, how: 'disable' })}>Disable</Btn> : <Btn size="small" onClick={() => allow(u)}>Enable</Btn>)}
          {u.id !== me.id && <Btn size="small" className="red" onClick={() => setLeaving({ user: u, how: 'remove' })}>Remove</Btn>}</span> }]} />
        {data && <Pager page={page} total={data.total} what={['person', 'people']} onPage={setPage} />}</section>
      {limit !== null && <FormModal title="Most cashiers" width={420} onClose={() => setLimit(null)} disabled={!(Number(limit) >= 1 && Number(limit) <= 99999)} save={async () => { await api('/admin/settings', { method: 'PUT', body: { 'staff.cashiers': String(Number(limit)) } }); reload() }}>
        <Field label="How many cashiers can there be?" help="From 1 to 99,999. When all places are taken, nobody can add another cashier. People who are disabled do not count."><input autoFocus data-first inputMode="numeric" maxLength={5} value={limit} onChange={(e) => setLimit(e.target.value.replace(/\D/g, ''))} /></Field></FormModal>}
      {open && <Person user={open} onClose={() => setOpen(null)} onEdit={() => { setEdit(open); setOpen(null) }} onChanged={() => { setOpen(null); reload() }} office={usesOffice(perms(open.roleId))} till={usesTill(perms(open.roleId))} onFresh={(what) => { setFresh({ user: open, what }); setOpen(null) }} onLeave={(how) => { setLeaving({ user: open, how }); setOpen(null) }} onAllow={() => { void allow(open); setOpen(null) }} />}
      {leaving && (leaving.how === 'disable'
        ? <Confirm title={`Disable ${leaving.user.fullName}?`} action="Disable" look="primary" onClose={() => setLeaving(null)} onYes={async () => { await api(`/admin/users/${leaving.user.id}/active`, { body: { active: false } }); say(`${leaving.user.fullName} is disabled`); reload() }}>
          <p>They are signed out everywhere now and cannot sign in until you press Enable. Their receipts and records stay.</p></Confirm>
        : <Confirm title={`Remove ${leaving.user.fullName}?`} action="Remove" onClose={() => setLeaving(null)} onYes={async () => { await api('/admin/users/' + leaving.user.id, { method: 'DELETE' }); say(`${leaving.user.fullName} is removed`); setPage(0); reload() }}>
          <p>Their account, phone number, password and PIN are deleted. This cannot be undone.</p><p>Only their name stays, on receipts and in the records. If they may come back, disable them instead.</p></Confirm>)}
      {fresh && <NewSecret {...fresh} onClose={() => setFresh(null)} onDone={reload} />}
      {edit && <FormModal title={edit.id ? edit.fullName! : 'Add user'} width={540} onClose={() => setEdit(null)} missing={missing} save={async () => {
        const body = { userName: edit.userName, fullName: edit.fullName, staffCode: edit.staffCode || null, roleId: edit.roleId, storeId: edit.storeId || null, active: edit.active, phone: edit.phone ?? '' }
        if (edit.id) await api('/admin/users/' + edit.id, { method: 'PUT', body }); else {
          const [pin, password] = [asksPin && give.pin ? give.pin : null, asksPassword ? give.password : null]
          const r = await api<{ staffCode: string }>('/admin/users', { body: { ...body, pin, password, keep: give.keep } })
          setAdded({ who: edit.fullName!, userName: edit.userName!, code: r.staffCode, pin: !!pin, password: !!password, keep: give.keep }) } reload() }}>
        <div className="grid2"><Field label="Full name"><input autoFocus data-first value={edit.fullName} onChange={(e) => setEdit({ ...edit, fullName: e.target.value })} /></Field><Field label="User name" help="For signing in to the office."><input autoCapitalize="none" autoComplete="off" value={edit.userName} onChange={(e) => setEdit({ ...edit, userName: e.target.value.toLowerCase() })} /></Field>
          <Field label="Role"><select value={edit.roleId ?? ''} onChange={(e) => setEdit({ ...edit, roleId: e.target.value })}><option value="">Choose a role</option>{roles?.roles.map((r) => <option key={r.id} value={r.id}>{r.name}</option>)}</select></Field>
          <Field label="Works at"><select value={edit.storeId ?? ''} onChange={(e) => setEdit({ ...edit, storeId: e.target.value || null })}>{!me.storeId && <option value="">All stores</option>}{stores.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}</select></Field>
          <Field label="Staff number" help="Typed at the till. Leave empty for the next free one."><input inputMode="numeric" maxLength={8} value={edit.staffCode ?? ''} onChange={(e) => setEdit({ ...edit, staffCode: e.target.value.replace(/\D/g, '') })} /></Field>
          <Field label="Phone"><input type="tel" autoComplete="off" maxLength={40} value={edit.phone ?? ''} onChange={(e) => setEdit({ ...edit, phone: e.target.value })} /></Field></div>
        {!edit.id && asksPassword && <GivePassword value={give.password} onChange={(password) => setGive((g) => ({ ...g, password }))} keep={give.keep} onKeep={(keep) => setGive((g) => ({ ...g, keep }))} />}
        {!edit.id && asksPin && <GivePin value={give.pin} onChange={(pin) => setGive((g) => ({ ...g, pin }))} help={asksPassword ? 'Only if they also sell at the till. 6 to 10 digits, not 123456.' : undefined} />}
        </FormModal>}
      {added && <Modal title={`${added.who} can sign in now`} width={460} onClose={() => setAdded(null)} footer={<Btn look="primary" data-first="" onClick={() => setAdded(null)}>Done</Btn>}><div className="stack">
        {added.pin && <p><b>At the till:</b> staff number <b>{added.code}</b> and the PIN you gave.</p>}{added.password && <p><b>In the office:</b> user name <b>{added.userName}</b> and the password you gave.{!added.keep && ' The first time, they choose a password of their own.'}</p>}
        <p className="muted">Tell them now. A PIN or password is never shown again, but you can always give a new one here.</p></div></Modal>}
    </div>
  )
}

function Person({ user: u, office, till, onClose, onEdit, onChanged, onFresh, onLeave, onAllow }: { user: User; office: boolean; till: boolean; onClose: () => void; onEdit: () => void; onChanged: () => void; onFresh: (what: 'pin' | 'password') => void; onLeave: (how: 'disable' | 'remove') => void; onAllow: () => void }) {
  const { me, zone } = useSession()
  const [ask, setAsk] = useState(false)
  const say = useToast()
  const go = useNavigate()
  return (
    <Modal title={u.fullName} width={460} onClose={onClose} footer={<Btn look="primary" onClick={onEdit}>Change details</Btn>}>
      <div className="stack">
        <p className="muted">{u.role}, staff number {u.staffCode}. Last sign-in {u.lastSignInAt ? dateTime(u.lastSignInAt, zone) : 'never'}.</p>
        <div className="stack tight">{u.id === me.id ? <Btn block icon={<KeyRound size={17} />} onClick={() => go('/account')}>Change my password or PIN</Btn> : <>
          {office && <Btn block icon={<KeyRound size={17} />} onClick={() => onFresh('password')}>Change password</Btn>}
          {(till || u.hasPin) && <Btn block icon={<Smartphone size={17} />} onClick={() => onFresh('pin')}>{u.hasPin ? 'Change till PIN' : 'Set a till PIN'}</Btn>}
          {u.totpEnabled && <Btn block icon={<ShieldCheck size={17} />} onClick={() => setAsk(true)}>Reset two-step sign-in</Btn>}
          {u.active ? <Btn block icon={<UserRoundX size={17} />} onClick={() => onLeave('disable')}>Disable</Btn> : <Btn block icon={<UserRoundCheck size={17} />} onClick={onAllow}>Enable</Btn>}
          <Btn block className="red" icon={<Trash2 size={17} />} onClick={() => onLeave('remove')}>Remove</Btn></>}</div>
      </div>
      {ask && <Confirm title="Reset two-step sign-in?" action="Reset" onClose={() => setAsk(false)} onYes={async () => { await api(`/admin/users/${u.id}/2fa-reset`, { method: 'POST' }); say('Two-step sign-in reset'); onChanged() }}><p>Do this only if you are sure it is really {u.fullName} asking. Until they set it up again, their password alone is enough.</p></Confirm>}
    </Modal>
  )
}

/** A new password or PIN for someone else, without the old one. */
function NewSecret({ user: u, what, onClose, onDone }: { user: User; what: 'pin' | 'password'; onClose: () => void; onDone: () => void }) {
  const [value, setValue] = useState('')
  const [keep, setKeep] = useState(false)
  const say = useToast()
  const pin = what === 'pin'
  return (
    <FormModal title={`${pin ? 'New till PIN' : 'New password'} for ${u.fullName}`} action={pin ? 'Save PIN' : 'Save password'} width={440} onClose={onClose} disabled={value.length < (pin ? 6 : 12)} save={async () => {
      await api(`/admin/users/${u.id}/${what}`, { body: pin ? { pin: value } : { password: value, keep } })
      say(pin ? `PIN of ${u.fullName} changed` : `Password of ${u.fullName} changed`); onDone() }}>
      {pin ? <GivePin first label="New PIN" value={value} onChange={setValue} /> : <GivePassword first value={value} onChange={setValue} keep={keep} onKeep={setKeep} />}
      <p className="small muted">{pin ? `They sign in at the till with staff number ${u.staffCode} and this PIN.` : `They sign in to the office as ${u.userName}. They are signed out everywhere now.`} The old {pin ? 'PIN' : 'password'} stops working.</p>
    </FormModal>
  )
}
