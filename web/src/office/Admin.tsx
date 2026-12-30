'use client'
import { useEffect, useState, type ReactNode } from 'react'
import { GivePassword, GivePin, usesOffice, usesTill } from '../lib/account'
import { Go, NavLink, useNavigate, useSearchParams } from '../lib/nav'
import { KeyRound, LockKeyhole, Plus, ShieldCheck, Smartphone } from 'lucide-react'
import { api, query, useApi } from '../lib/api'
import { ago, count, dateTime, day, percent, plural, time } from '../lib/format'
import { tillAddresses } from '../lib/till-address'
import { Btn, Check, Confirm, Field, FormModal, Modal, Notice, PAGE, Pager, PercentBox, SearchBox, Table, Tag, useToast, useTry } from '../lib/ui'
import { actionName } from './actions'
import { AntennaAdmin } from './Stock'
import { StoreField, useRange, useSession, ZoneField } from './session'

/** What this person may see here: address, name and screen. */
function useTabs() {
  const { can } = useSession()
  const tabs: [string, string, boolean, ReactNode][] = [
    ['staff', 'Staff', can('staff'), <Staff />], ['roles', 'Roles', can('staff'), <Roles />], ['hours', 'Hours worked', can('staff'), <Hours />], ['stores', 'Stores', can('settings'), <Stores />], ['tills', 'Tills', can('settings'), <Tills />], ['antennas', 'RFID readers', can('settings'), <AntennaAdmin />],
    ['tax', 'Sales tax', can('settings'), <Taxes />], ['settings', 'Settings', can('settings'), <Settings />], ['audit', 'Audit log', can('audit'), <AuditLog />], ['backups', 'Backups', can('backup'), <Backups />]]
  return tabs.filter((t) => t[2])
}

export function AdminTab({ tab }: { tab?: string }) {
  const mine = useTabs()
  return mine.find((t) => t[0] === tab)?.[3] ?? <Go to={mine[0] ? '/admin/' + mine[0][0] : '/'} />
}

export default function Admin({ children }: { children: ReactNode }) {
  const mine = useTabs()
  return (
    <div className="page">
      <div className="tabs">{mine.map(([p, t]) => <NavLink key={p} to={'/admin/' + p}>{t}</NavLink>)}</div>
      {children}
    </div>
  )
}

// ---------- staff ----------

type User = { id: string; userName: string; fullName: string; phone: string; staffCode: string; roleId: string; role: string; storeId: string | null; active: boolean; totpEnabled: boolean; hasPin: boolean; lastSignInAt: string | null; lockedUntil: string | null; clockedIn: boolean }
type Role = { id: string; name: string; permissions: string[]; requireTwoFactor: boolean; builtIn: boolean; people: number }
type RoleData = { permissions: { key: string; label: string; group: string }[]; roles: Role[] }

function Staff() {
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
  const go = useNavigate()
  const perms = (roleId?: string) => roles?.roles.find((r) => r.id === roleId)?.permissions ?? []
  const add = () => { setGive({ pin: '', password: '', keep: false }); setEdit({ userName: '', fullName: '', roleId: roles?.roles.find((r) => r.name === 'Cashier')?.id, storeId: me.storeId ?? stores[0]?.id, active: true }) }
  // Whoever only sells signs in with a PIN, and everyone else in the office with a password.
  const [asksPin, asksPassword] = [usesTill(perms(edit?.roleId)), usesOffice(perms(edit?.roleId))]
  const missing = !edit?.fullName?.trim() ? 'Type the full name' : !edit.userName?.trim() ? 'Type a user name' : !edit.roleId ? 'Choose a role' : edit.id ? undefined
    : asksPassword && give.password.length < 12 ? 'Give a password of 12 characters or more' : asksPin && (give.pin.length < 6 && (give.pin !== '' || !asksPassword)) ? 'Give a PIN of 6 digits or more' : undefined
  const locked = (u: User) => !!u.lockedUntil && new Date(u.lockedUntil) > new Date()
  return (
    <>
      <div className="page-head"><div><h1>Staff</h1><p>Give each person their own account, so the records show who did what.</p></div><Btn look="primary" icon={<Plus size={18} />} disabled={!roles} onClick={add}>Add a person</Btn></div>
      <div className="row between wrap"><div className="filters grow"><SearchBox value={q} onChange={(v) => { setQ(v); setPage(0) }} placeholder="Name, staff number, phone or role" /></div>
        {data && <span className="row wrap"><span><b className="num">{count(data.cashiers)}</b> of <b className="num">{count(data.most)}</b> cashiers</span>{can('settings') && !me.storeId && <Btn size="small" onClick={() => setLimit(String(data.most))}>Change the limit</Btn>}</span>}</div>
      <section className="card staff-list"><Table rows={data?.rows} loading={loading} error={error} rowKey={(u) => u.id} onRow={setOpen} off={(u) => !u.active} empty="No staff yet." cols={[
        { head: 'Name', cell: (u) => <><span className="strong">{u.fullName}</span><div className="sub">{[u.userName, u.phone].filter(Boolean).join(', ')}</div></> }, { head: 'Role', cell: (u) => <>{u.role}{stores.length > 1 && <div className="sub">{stores.find((s) => s.id === u.storeId)?.name ?? 'All stores'}</div>}</> }, { head: 'Staff no.', cell: (u) => u.staffCode }, { head: 'Last sign-in', cell: (u) => ago(u.lastSignInAt) },
        { head: '', cell: (u) => <span className="row wrap" style={{ gap: 5 }}>{!u.active && <Tag>Off</Tag>}{locked(u) && <Tag kind="bad" icon={<LockKeyhole />}>Locked</Tag>}{u.clockedIn && <Tag kind="good">Clocked in</Tag>}{u.totpEnabled && <Tag icon={<ShieldCheck />}>Two-step</Tag>}{!u.hasPin && u.active && usesTill(perms(u.roleId)) && <Tag kind="warn">No till PIN</Tag>}</span> },
        { head: '', cell: (u) => u.active && (u.id === me.id ? <Btn size="small" onClick={() => go('/account')}>Change password</Btn> : usesOffice(perms(u.roleId)) ? <Btn size="small" onClick={() => setFresh({ user: u, what: 'password' })}>Change password</Btn> : <Btn size="small" onClick={() => setFresh({ user: u, what: 'pin' })}>{u.hasPin ? 'Change PIN' : 'Set a PIN'}</Btn>) }]} />
        {data && <Pager page={page} total={data.total} what={['person', 'people']} onPage={setPage} />}</section>
      {limit !== null && <FormModal title="Most cashiers" width={420} onClose={() => setLimit(null)} disabled={!(Number(limit) >= 1 && Number(limit) <= 99999)} save={async () => { await api('/admin/settings', { method: 'PUT', body: { 'staff.cashiers': String(Number(limit)) } }); reload() }}>
        <Field label="How many cashiers can there be?" help="From 1 to 99,999. When all places are taken, nobody can add another cashier. People who are switched off do not count."><input autoFocus data-first inputMode="numeric" maxLength={5} value={limit} onChange={(e) => setLimit(e.target.value.replace(/\D/g, ''))} /></Field></FormModal>}
      {open && <Person user={open} onClose={() => setOpen(null)} onEdit={() => { setEdit(open); setOpen(null) }} onChanged={() => { setOpen(null); reload() }} office={usesOffice(perms(open.roleId))} till={usesTill(perms(open.roleId))} onFresh={(what) => { setFresh({ user: open, what }); setOpen(null) }} />}
      {fresh && <NewSecret {...fresh} onClose={() => setFresh(null)} onDone={reload} />}
      {edit && <FormModal title={edit.id ? edit.fullName! : 'Add a person'} width={540} onClose={() => setEdit(null)} missing={missing} save={async () => {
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
        {edit.id && <Check checked={!!edit.active} onChange={(active) => setEdit({ ...edit, active })}>Can sign in. Untick when someone leaves; their records stay.</Check>}</FormModal>}
      {added && <Modal title={`${added.who} can sign in now`} width={460} onClose={() => setAdded(null)} footer={<Btn look="primary" data-first="" onClick={() => setAdded(null)}>Done</Btn>}><div className="stack">
        {added.pin && <p><b>At the till:</b> staff number <b>{added.code}</b> and the PIN you gave.</p>}{added.password && <p><b>In the office:</b> user name <b>{added.userName}</b> and the password you gave.{!added.keep && ' The first time, they choose a password of their own.'}</p>}
        <p className="muted">Tell them now. A PIN or password is never shown again, but you can always give a new one here.</p></div></Modal>}
    </>
  )
}

function Person({ user: u, office, till, onClose, onEdit, onChanged, onFresh }: { user: User; office: boolean; till: boolean; onClose: () => void; onEdit: () => void; onChanged: () => void; onFresh: (what: 'pin' | 'password') => void }) {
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
          {u.totpEnabled && <Btn block icon={<ShieldCheck size={17} />} onClick={() => setAsk(true)}>Reset two-step sign-in</Btn>}</>}</div>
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

function Roles() {
  const { can } = useSession()
  const { data, loading, error, reload } = useApi<RoleData>('/admin/roles')
  const [edit, setEdit] = useState<Partial<Role> | null>(null)
  const groups = [...new Set(data?.permissions.map((p) => p.group))]
  return (
    <>
      <div className="page-head"><div><h1>Roles</h1><p>What each kind of person may do.</p></div><Btn look="primary" icon={<Plus size={18} />} onClick={() => setEdit({ name: '', permissions: ['sell'], requireTwoFactor: false })}>New role</Btn></div>
      <section className="card"><Table what={['role', 'roles']} rows={data?.roles} loading={loading} error={error} rowKey={(r) => r.id} onRow={setEdit} empty="" cols={[{ head: 'Role', cell: (r) => <b>{r.name}</b> }, { head: 'May do', cell: (r) => `${r.permissions.length} of ${data!.permissions.length} things` }, { head: '', cell: (r) => r.requireTwoFactor && <Tag icon={<ShieldCheck />}>Two-step required</Tag> }, { head: 'People', n: true, cell: (r) => r.people }]} /></section>
      {edit && data && <FormModal title={edit.id ? edit.name! : 'New role'} width={640} onClose={() => setEdit(null)} disabled={!edit.name?.trim()} save={async () => { await api('/admin/roles' + (edit.id ? '/' + edit.id : ''), { method: edit.id ? 'PUT' : 'POST', body: { name: edit.name, permissions: edit.permissions, requireTwoFactor: edit.requireTwoFactor } }); reload() }}>
        <Field label="Name"><input autoFocus={!edit.id} data-first={edit.id ? undefined : ""} value={edit.name} onChange={(e) => setEdit({ ...edit, name: e.target.value })} /></Field>
        {groups.map((g) => <fieldset key={g} style={{ border: 0, padding: 0, margin: 0 }}><legend className="strong" style={{ padding: 0, marginBottom: 4 }}>{g}</legend><div className="grid2" style={{ gap: '2px 14px' }}>{data.permissions.filter((p) => p.group === g).map((p) => <Check key={p.key} disabled={!can(p.key)} checked={!!edit.permissions?.includes(p.key)} onChange={(on) => setEdit({ ...edit, permissions: on ? [...edit.permissions!, p.key] : edit.permissions!.filter((x) => x !== p.key) })}>{p.label}</Check>)}</div></fieldset>)}
        <Check checked={!!edit.requireTwoFactor} onChange={(requireTwoFactor) => setEdit({ ...edit, requireTwoFactor })}><b>Require two-step sign-in</b><br /><span className="small muted">They must use a phone code as well as a password to open the office.</span></Check></FormModal>}
    </>
  )
}

function Hours() {
  const { stores } = useSession()
  const [range, picker] = useRange('week')
  const { data, loading, error } = useApi<{ id: string; userId: string; storeId: string; inAt: string; outAt: string | null; name: string }[]>('/admin/hours' + query({ ...range }))
  const zone = (id: string) => stores.find((s) => s.id === id)?.timeZone
  const span = (a: string, b: string | null) => (b ? (new Date(b).getTime() - new Date(a).getTime()) / 36e5 : 0)
  const people = [...new Map((data ?? []).map((r) => [r.userId, r.name]))].map(([id, name]) => ({ id, name, hours: data!.filter((r) => r.userId === id).reduce((s, r) => s + span(r.inAt, r.outAt), 0), days: data!.filter((r) => r.userId === id).length }))
  const h = (n: number) => `${Math.floor(n)} h ${String(Math.round((n % 1) * 60) % 60).padStart(2, '0')} min`
  return (
    <>
      <div className="page-head"><div><h1>Hours worked</h1><p>People clock in and out at the till with their staff number and PIN.</p></div></div>
      <div className="filters">{picker}</div>
      <section className="card"><Table what={['person', 'people']} about={query({ ...range })} rows={data && people} loading={loading} error={error} rowKey={(p) => p.id} empty="Nobody clocked in during these dates." cols={[{ head: 'Name', cell: (p) => <b>{p.name}</b> }, { head: 'Times', n: true, cell: (p) => p.days }, { head: 'Hours', n: true, cell: (p) => h(p.hours) }]} /></section>
      {!!data?.length && <section className="card"><Table about={query({ ...range })} rows={data} rowKey={(r) => r.id} empty="" cols={[{ head: 'Name', cell: (r) => r.name }, { head: 'Day', cell: (r) => new Date(r.inAt).toLocaleDateString('en-GB', { timeZone: zone(r.storeId), weekday: 'short', day: 'numeric', month: 'short' }) }, { head: 'In', cell: (r) => time(r.inAt, zone(r.storeId)) }, { head: 'Out', cell: (r) => (r.outAt ? time(r.outAt, zone(r.storeId)) : <Tag kind="good">Still in</Tag>) }, { head: 'Hours', n: true, cell: (r) => (r.outAt ? h(span(r.inAt, r.outAt)) : '') }]} /></section>}
    </>
  )
}

// ---------- stores and tills ----------

type Store = { id: string; code: string; name: string; address: string; address2: string; city: string; state: string; zip: string; country: string; phone: string; fax: string; taxNumber: string; timeZone: string; currency: string; pricesIncludeTax: boolean; cashRounding: number; receiptFooter: string; active: boolean }
function Stores() {
  const { me, reload: session } = useSession()
  const { data, loading, error, reload } = useApi<Store[]>('/admin/stores')
  const [edit, setEdit] = useState<Partial<Store> | null>(null)
  const put = (p: Partial<Store>) => setEdit({ ...edit, ...p })
  const say = useToast()
  const add = () => setEdit({ code: '', name: '', address: '', address2: '', city: '', state: '', zip: '', country: '', phone: '', fax: '', taxNumber: '', timeZone: data?.[0]?.timeZone ?? 'Asia/Karachi', currency: 'Rs', pricesIncludeTax: data?.[0]?.pricesIncludeTax ?? true, cashRounding: 100, receiptFooter: 'Thank you for shopping with us.', active: true })
  // “Add a store” at the top of every page comes here.
  const [params, setParams] = useSearchParams()
  useEffect(() => { if (params.has('add') && data) { if (!me.storeId) add(); setParams({}, { replace: true }) } }, [params, data])
  return (
    <>
      <div className="page-head"><div><h1>Stores</h1></div>{!me.storeId && <Btn look="primary" icon={<Plus size={18} />} onClick={add}>Add a store</Btn>}</div>
      <section className="card"><Table what={['store', 'stores']} rows={data} loading={loading} error={error} rowKey={(s) => s.id} onRow={setEdit} off={(s) => !s.active} empty="" cols={[{ head: 'Store', cell: (s) => <><span className="strong">{s.name}</span><div className="sub">{s.code}</div></> }, { head: 'Address', cell: (s) => [s.address, s.city].filter(Boolean).join(', ') }, { head: 'Time zone', cell: (s) => s.timeZone }, { head: 'Prices', cell: (s) => (s.pricesIncludeTax ? 'Include tax' : 'Tax added on top') }, { head: '', cell: (s) => !s.active && <Tag>Off</Tag> }]} /></section>
      {edit && <FormModal title={edit.id ? edit.name! : 'Add a store'} width={640} onClose={() => setEdit(null)} disabled={!edit.name?.trim() || !edit.code?.trim()} save={async () => { await api('/admin/stores' + (edit.id ? '/' + edit.id : ''), { method: edit.id ? 'PUT' : 'POST', body: edit }); reload(); await session(); if (!edit.id) say(`${edit.name} added. Next, add its till in Tills.`) }}>
        <div className="grid2"><Field label="Name"><input autoFocus data-first value={edit.name} onChange={(e) => put({ name: e.target.value })} /></Field><Field label="Code" help="Part of every receipt number."><input maxLength={6} value={edit.code} onChange={(e) => put({ code: e.target.value.toUpperCase() })} /></Field>
          {([['address', 'Address 1'], ['address2', 'Address 2'], ['city', 'City'], ['state', 'State or province'], ['zip', 'Postal code'], ['country', 'Country'], ['phone', 'Phone'], ['fax', 'Fax']] as const).map(([k, t]) => <Field key={k} label={t}><input value={edit[k] ?? ''} onChange={(e) => put({ [k]: e.target.value })} /></Field>)}<Field label="Tax registration number"><input value={edit.taxNumber} onChange={(e) => put({ taxNumber: e.target.value })} /></Field><ZoneField value={edit.timeZone ?? ''} onChange={(timeZone) => put({ timeZone })} />
          <Field label="Round cash to"><select value={edit.cashRounding} onChange={(e) => put({ cashRounding: Number(e.target.value) })}><option value={1}>No rounding</option><option value={50}>50 paisa</option><option value={100}>Rs 1</option><option value={500}>Rs 5</option><option value={1000}>Rs 10</option></select></Field><Field label="Currency sign"><input maxLength={5} value={edit.currency} onChange={(e) => put({ currency: e.target.value })} /></Field></div>
        <Field label="Message at the bottom of receipts"><textarea maxLength={300} value={edit.receiptFooter} onChange={(e) => put({ receiptFooter: e.target.value })} /></Field>
        <Check checked={!!edit.pricesIncludeTax} onChange={(pricesIncludeTax) => put({ pricesIncludeTax })}>Shelf prices already include tax. This cannot change after the first sale.</Check>{edit.id && <Check checked={!!edit.active} onChange={(active) => put({ active })}>Store is open for business</Check>}</FormModal>}
    </>
  )
}

/** Where the till's own computer finds the till page. "localhost" is only ever this computer, so there the server says what the others have to type. */
function TillAt({ urls }: { urls: string[] }) {
  const at = tillAddresses(location, urls)
  if (!at.length) return <Notice kind="warn">Other computers cannot reach this system yet. Start it with the setting Handhelds, for example https://*:5443.</Notice>
  return <><p>On the till's computer, open {at.length > 1 ? 'one of these addresses' : 'this address'}:</p><div className="stack tight">{at.map((a) => <b key={a} className="mono">{a}</b>)}</div>
    {at[0] !== location.origin + '/till' && <p className="small muted">Both computers must be on the same network. The browser there warns once, because the program made its own certificate.</p>}</>
}

type TillRow = { id: string; number: number; name: string; storeId: string; store: string; enrolled: boolean; here: boolean; lastSeenAt: string | null; lastSaleAt: string | null; lastReceiptSeq: number; openShift: string | null; silent: boolean }
function Tills() {
  const { stores, me } = useSession()
  const { data, loading, error, reload } = useApi<TillRow[]>('/admin/tills')
  const [add, setAdd] = useState<{ name: string; storeId: string } | null>(null)
  const [code, setCode] = useState<{ name: string; code: string; urls: string[] } | null>(null)
  const [open, setOpen] = useState<TillRow | null>(null)
  const [ask, setAsk] = useState<'block' | 'retire' | null>(null)
  const run = useTry()
  const closeAll = () => { setAsk(null); setOpen(null) }
  return (
    <>
      <div className="page-head"><div><h1>Tills</h1><p>A till runs on its own computer or tablet, not here. Press a till, then <b>Set up</b>, to get its address and code.</p></div><Btn look="primary" icon={<Plus size={18} />} onClick={() => setAdd({ name: `Till ${(data?.length ?? 0) + 1}`, storeId: me.storeId ?? stores[0].id })}>Add a till</Btn></div>
      <section className="card"><Table what={['till', 'tills']} rows={data} loading={loading} error={error} rowKey={(t) => t.id} onRow={setOpen} empty="No tills yet." cols={[{ head: 'Till', cell: (t) => <><span className="strong">{t.name}</span><div className="sub">{t.store}, number {t.number}</div></> }, { head: 'In touch', cell: (t) => (t.enrolled ? ago(t.lastSeenAt) : '') }, { head: 'Last sale', cell: (t) => (t.lastSaleAt ? ago(t.lastSaleAt) : '') }, { head: 'Receipts', n: true, cell: (t) => count(t.lastReceiptSeq) },
        { head: '', cell: (t) => <span className="row wrap" style={{ gap: 5 }}>{!t.enrolled ? <Tag kind="warn">Not set up</Tag> : t.silent ? <Tag kind="bad">No contact</Tag> : <Tag kind="good">Working</Tag>}{t.here && <Tag kind="info">This browser</Tag>}{t.openShift && <Tag kind="info">Open, {t.openShift}</Tag>}</span> }]} /></section>
      {add && <FormModal title="Add a till" width={420} onClose={() => setAdd(null)} disabled={!add.name.trim() || !add.storeId} save={async () => { const r = await api<{ code: string; urls: string[] }>('/admin/tills', { body: add }); setCode({ name: add.name, ...r }); reload() }}><Field label="Name"><input autoFocus data-first value={add.name} onChange={(e) => setAdd({ ...add, name: e.target.value })} /></Field><StoreField value={add.storeId} onChange={(storeId) => setAdd({ ...add, storeId })} /></FormModal>}
      {open && <Modal title={open.name} width={440} onClose={() => setOpen(null)}><div className="stack tight">
        <Btn block look="primary" onClick={async () => { const name = open.name; if (await run(async () => { setCode({ name, ...await api<{ code: string; urls: string[] }>(`/admin/tills/${open.id}/code`, { method: 'POST' }) }) })) setOpen(null) }}>{open.enrolled ? 'Set up on another device' : 'Set up'}</Btn>
        {open.enrolled && <Btn block onClick={() => setAsk('block')}>Device lost or stolen: block it</Btn>}<Btn block onClick={() => setAsk('retire')}>Remove this till</Btn></div></Modal>}
      {ask === 'block' && open && <Confirm title={`Block ${open.name}?`} action="Block" onClose={() => setAsk(null)} onYes={async () => { await api(`/admin/tills/${open.id}/block`, { method: 'POST' }); closeAll(); reload() }}><p>The device stops working at once. Any sales on it that were not sent yet stay on that device and can only be sent if it is set up again.</p></Confirm>}
      {ask === 'retire' && open && <Confirm title={`Remove ${open.name}?`} action="Remove" onClose={() => setAsk(null)} onYes={async () => { await api(`/admin/tills/${open.id}/retire`, { method: 'POST' }); closeAll(); reload() }}><p>It can no longer sell. Its past sales stay in all reports.</p></Confirm>}
      {code && <Modal title={`Set up ${code.name}`} width={440} onClose={() => setCode(null)} footer={<Btn look="primary" onClick={() => { setCode(null); reload() }}>Done</Btn>}><div className="stack"><TillAt urls={code.urls} /><p>Then type this code there. It works once, for 15 minutes.</p><div className="display mono" style={{ textAlign: 'center', letterSpacing: '.12em' }}>{code.code}</div></div></Modal>}
    </>
  )
}

// ---------- tax and settings ----------

type Tax = { id: string; name: string; rateBp: number; number: number; active: boolean }
function Taxes() {
  const { data, loading, error, reload } = useApi<Tax[]>('/tax-rates')
  const [edit, setEdit] = useState<{ id?: string; name: string; rateBp: number | null; number: number; active: boolean } | null>(null)
  return (
    <>
      <div className="page-head"><div><h1>Sales tax</h1><p>Every product has one of these rates. A product with none cannot be sold.</p></div><Btn look="primary" icon={<Plus size={18} />} onClick={() => setEdit({ name: '', rateBp: null, number: 1, active: true })}>New rate</Btn></div>
      <section className="card"><Table rows={data} loading={loading} error={error} rowKey={(t) => t.id} onRow={setEdit} off={(t) => !t.active} empty="No tax rates. The till will refuse every sale until you add one." cols={[{ head: 'Name', cell: (t) => <b>{t.name}</b> }, { head: 'Column', cell: (t) => (t.rateBp ? `Tax ${t.number}` : '') }, { head: 'Rate', n: true, cell: (t) => percent(t.rateBp) }, { head: '', cell: (t) => !t.active && <Tag>Off</Tag> }]} /></section>
      {edit && <FormModal title={edit.id ? 'Tax rate' : 'New tax rate'} width={420} onClose={() => setEdit(null)} disabled={!edit.name.trim() || edit.rateBp === null} save={async () => { await api('/admin/tax-rates' + (edit.id ? '/' + edit.id : ''), { method: edit.id ? 'PUT' : 'POST', body: { name: edit.name, rateBp: edit.rateBp, number: edit.number, active: edit.active } }); reload() }}>
        {edit.id && <Notice>A new rate applies to sales from now on. Past receipts keep the rate they had.</Notice>}<Field label="Name"><input autoFocus data-first value={edit.name} onChange={(e) => setEdit({ ...edit, name: e.target.value })} /></Field><Field label="Rate (%)"><PercentBox value={edit.rateBp} onChange={(rateBp) => setEdit({ ...edit, rateBp })} /></Field><Field label="Column" help="Invoices show two taxes, as in Retail Plus. Use Tax 2 for a second kind of tax."><select value={edit.number} onChange={(e) => setEdit({ ...edit, number: Number(e.target.value) })}><option value={1}>Tax 1</option><option value={2}>Tax 2</option></select></Field>{edit.id && <Check checked={edit.active} onChange={(active) => setEdit({ ...edit, active })}>In use</Check>}</FormModal>}
    </>
  )
}

function Settings() {
  const { reload: session } = useSession()
  const { data, error, reload } = useApi<{ key: string; label: string; help: string; value: string }[]>('/admin/settings')
  const [change, setChange] = useState<Record<string, string>>({})
  const run = useTry()
  if (error) return <Notice kind="bad">{error}</Notice>
  if (!data) return <div className="loading" />
  const v = (k: string) => change[k] ?? data.find((s) => s.key === k)!.value
  const put = (k: string, x: string) => setChange({ ...change, [k]: x })
  const groups: [string, string[]][] = [['Business', ['business.name']], ['Payment', ['pay.card', 'pay.wallet', 'pay.account', 'pay.cheque']], ['Invoices and statements', ['invoice.header', 'invoice.footer', 'invoice.penalty', 'invoice.grace']], ['Orders to suppliers', ['order.header']], ['Stock notices', ['stock.low', 'stock.critical', 'stock.high']], ['Selling without stock', ['stock.oversell']], ['Labels from the shop scale', ['scale.labels', 'scale.price']], ['Loyalty points', ['loyalty.pointsPer100', 'loyalty.pointValue']], ['Staff', ['staff.cashiers']], ['Tills', ['till.offlineHours', 'till.silentHours']], ['Backups', ['backup.keep']]]
  return (
    <>
      <div className="page-head"><div><h1>Settings</h1><p>They apply to all stores.</p></div><Btn look="primary" disabled={!Object.keys(change).length} onClick={async () => { if (await run(() => api('/admin/settings', { method: 'PUT', body: change }), 'Settings saved')) { setChange({}); reload(); await session() } }}>Save</Btn></div>
      <div className="grid2" style={{ gap: 18, gridTemplateColumns: 'repeat(auto-fit, minmax(320px, 1fr))', alignItems: 'start' }}>{groups.map(([title, keys]) => <section key={title} className="card"><header><h2>{title}</h2></header><div className="body stack">{keys.map((k) => { const s = data.find((x) => x.key === k)!
        if (k.startsWith('pay.') || k === 'scale.labels') return <Check key={k} checked={v(k) === 'on'} onChange={(on) => put(k, on ? 'on' : 'off')}>{s.label}</Check>
        if (k === 'scale.price') return <Field key={k} label={s.label} help={s.help || undefined}><select value={v(k)} disabled={v('scale.labels') !== 'on'} onChange={(e) => put(k, e.target.value)}><option value="99.99">Up to 99.99, with paisa</option><option value="9999">Up to 9,999, whole rupees</option></select></Field>
        if (k.endsWith('er') && (k.startsWith('invoice.') || k.startsWith('order.'))) return <Field key={k} label={s.label} help={s.help || undefined}><textarea className="input" rows={k === 'invoice.footer' ? 2 : 5} value={v(k)} onChange={(e) => put(k, e.target.value)} /></Field>
        if (k === 'stock.oversell') return <Field key={k} label={s.label}><select value={v(k)} onChange={(e) => put(k, e.target.value)}><option value="ask">A supervisor must approve the sale</option><option value="allow">Sell anyway and mark it for review</option></select></Field>
        return <Field key={k} label={s.label} help={s.help || undefined}><input inputMode={k === 'business.name' ? undefined : 'numeric'} value={v(k)} onChange={(e) => put(k, e.target.value)} /></Field> })}</div></section>)}</div>
    </>
  )
}

// ---------- audit and backups ----------

type Audit = { id: number; at: string; userName: string; action: string; subject: string; detail: string; ip: string }
function AuditLog() {
  const { zone } = useSession()
  const [params] = useSearchParams()
  const [q, setQ] = useState(params.get('q') ?? '')
  const [page, setPage] = useState(0)
  const { data, loading, error } = useApi<{ total: number; rows: Audit[] }>('/admin/audit' + query({ q, page, size: PAGE }))
  const [open, setOpen] = useState<Audit | null>(null)
  const [check, setCheck] = useState<{ rows: number; brokenAt: number | null } | null>(null)
  const run = useTry()
  return (
    <>
      <div className="page-head"><div><h1>Audit log</h1><p>Who did what and when. Nobody can change or delete it, not even an admin.</p></div><Btn icon={<ShieldCheck size={17} />} onClick={() => run(async () => setCheck(await api('/admin/audit/verify')))}>Check it is untouched</Btn></div>
      {check && (check.brokenAt ? <Notice kind="bad">Entry {check.brokenAt} does not match the one before it. Someone has changed the database file directly. Compare it with a backup.</Notice> : <Notice kind="good">All {count(check.rows)} entries are intact.</Notice>)}
      <div className="filters"><SearchBox value={q} onChange={(v) => { setQ(v); setPage(0) }} placeholder="Person, action or item" /></div>
      <section className="card"><Table rows={data?.rows} loading={loading} error={error} rowKey={(a) => String(a.id)} onRow={setOpen} empty="Nothing matches." cols={[{ head: 'When', cell: (a) => dateTime(a.at, zone) }, { head: 'Who', cell: (a) => a.userName || 'System' }, { head: 'Action', cell: (a) => actionName(a.action) }, { head: 'What', cell: (a) => <><span className="strong">{a.subject}</span><div className="sub clip" style={{ maxWidth: 420 }}>{a.detail}</div></> }, { head: 'From', cell: (a) => <span className="muted small">{a.ip}</span> }]} />
        {data && <Pager page={page} total={data.total} what={['entry', 'entries']} onPage={setPage} />}</section>
      {open && <Modal title={actionName(open.action)} width={600} onClose={() => setOpen(null)}><div className="stack"><p className="muted">{dateTime(open.at, zone)}, {open.userName || 'System'}{open.ip && `, from ${open.ip}`}. Entry {open.id}, {open.action}.</p><p className="strong">{open.subject}</p>{open.detail && <div className="card pad mono" style={{ maxHeight: 340, overflow: 'auto', whiteSpace: 'pre-wrap' }}>{open.detail}</div>}</div></Modal>}
    </>
  )
}

function Backups() {
  const { zone } = useSession()
  const { data, loading, error, reload } = useApi<{ name: string; at: string; bytes: number; good: boolean }[]>('/admin/backups')
  const run = useTry()
  return (
    <>
      <div className="page-head"><div><h1>Backups</h1><p>Made every day by itself, then opened again to prove it works.</p></div><Btn look="primary" onClick={async () => { if (await run(() => api('/admin/backups', { method: 'POST', timeout: 120000 }), 'Backup made and checked')) reload() }}>Back up now</Btn></div>
      <Notice kind="warn">These files are on the same computer as the shop's data. Copy the backups folder to another disk or computer regularly, in case this one is lost.</Notice>
      <section className="card"><Table what={['backup', 'backups']} rows={data} loading={loading} error={error} rowKey={(b) => b.name} empty="No backups yet. The first is made within a day." cols={[{ head: 'Backup', cell: (b) => <><span className="strong">{day(b.at.slice(0, 10))}</span><div className="sub">{b.name}</div></> }, { head: 'Made', cell: (b) => dateTime(b.at, zone) }, { head: 'Size', n: true, cell: (b) => `${(b.bytes / 1048576).toFixed(1)} MB` }, { head: '', cell: (b) => (b.good ? <Tag kind="good">Checked</Tag> : <Tag kind="warn">Not checked</Tag>) }]} /></section>
      <p className="muted small">To restore, stop the server and follow “Restoring a backup” in the README. {data && plural(data.length, 'backup')} kept.</p>
    </>
  )
}
