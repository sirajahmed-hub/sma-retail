'use client'
import { useEffect, useId, useState, type ReactNode } from 'react'
import { ExternalLink, ImagePlus, Trash2 } from 'lucide-react'
import { messageOf } from './api'
import { MOST_PICTURE, PICTURE_RULE, PICTURE_TIP, PICTURE_TYPES, pictureProblem, THUMB } from './picture'
import { Btn, Check, Field, IntBox, Modal, MoneyBox, Notice, PercentBox } from './ui'

// The CLIENT ENTRY window of Retail Plus. The till and the office use the same one, and suppliers have it too.

export type Client = {
  id?: string; firstName: string; lastName: string; title: string; company: string; address1: string; address2: string; city: string; state: string; zip: string; country: string
  clientType: string; email: string; website: string; phone: string; ext: string; fax: string; mobile: string; birthday: string | null; shipTo: string; accountNo: string
  priceLevel: number; discountBp: number; points: number; exemptTax1: boolean; exemptTax2: boolean
  creditLimit?: number; expiry?: string; notes?: string; picture?: string; lastMailing?: string | null; code?: string; active?: boolean
}
export const noClient = (): Client => ({ firstName: '', lastName: '', title: '', company: '', address1: '', address2: '', city: '', state: '', zip: '', country: '', clientType: '', email: '', website: '', phone: '', ext: '', fax: '', mobile: '', birthday: null, shipTo: '', accountNo: '', priceLevel: 1, discountBp: 0, points: 0, exemptTax1: false, exemptTax2: false })

const names = Object.keys({ ...noClient(), creditLimit: 0, expiry: '', notes: '', picture: '', lastMailing: null, code: '', active: true }) as (keyof Client)[]
/** Only what was changed, so nobody sends a price level or a credit limit they never touched. */
export function clientChanges(now: Client, before: Client): Record<string, unknown> {
  return Object.fromEntries(names.filter((k) => now[k] !== undefined && now[k] !== before[k]).map((k) => [k, now[k] ?? '']))
}
export const clientNamed = (c: Client) => !!(c.firstName.trim() || c.lastName.trim() || c.company.trim())

async function shrunk(file: Blob, most: number) {
  const picture = await createImageBitmap(file).catch(() => { throw new Error('That file is not a picture this browser can open. Choose a JPG or PNG photo.') })
  const scale = Math.min(1, most / Math.max(picture.width, picture.height))
  const canvas = document.createElement('canvas')
  canvas.width = Math.max(1, Math.round(picture.width * scale)); canvas.height = Math.max(1, Math.round(picture.height * scale))
  const pen = canvas.getContext('2d')!
  pen.imageSmoothingQuality = 'high'
  pen.fillStyle = '#fff'; pen.fillRect(0, 0, canvas.width, canvas.height)
  pen.drawImage(picture, 0, 0, canvas.width, canvas.height)
  picture.close()
  return canvas
}
/** Shrinks a client's photo in the browser, so a picture from a phone does not weigh five megabytes in the database. */
export async function smallPhoto(file: Blob): Promise<string> {
  const canvas = await shrunk(file, 480)
  for (const quality of [0.82, 0.65, 0.45]) { const data = canvas.toDataURL('image/jpeg', quality); if (data.length < 190_000) return data }
  throw new Error('That picture is too detailed to keep. Choose a smaller one.')
}
/** An item's picture: only a thumbnail of about 2 KB, because there can be millions of items. */
export async function thumbnail(file: Blob): Promise<string> {
  const wrong = pictureProblem(file)
  if (wrong) throw new Error(file.size > MOST_PICTURE ? `${wrong} ${PICTURE_TIP}` : wrong)
  const canvas = await shrunk(file, THUMB)
  for (const quality of [0.6, 0.45, 0.3, 0.15]) {
    const webp = canvas.toDataURL('image/webp', quality), data = webp.startsWith('data:image/webp') ? webp : canvas.toDataURL('image/jpeg', quality) // a browser that cannot write WebP answers with a PNG
    if ((data.length - data.indexOf(',') - 1) * 3 / 4 <= MOST_PICTURE) return data
  }
  throw new Error('That picture is too detailed to keep. Choose a simpler one.')
}

export function PhotoBox({ value, onChange, what, thumb }: { value: string; onChange?: (v: string) => void; what: string; thumb?: boolean }) {
  const [error, setError] = useState('')
  const id = useId()
  return (
    <div className={'photo-box' + (thumb ? ' small' : '')}>
      {value ? <img src={value} alt={what} /> : <span className="muted">No photo</span>}
      {onChange && <div className="row"><label className="btn small" htmlFor={id}><ImagePlus size={16} />{value ? 'Change' : 'Add photo'}</label>
        <input id={id} type="file" accept={thumb ? PICTURE_TYPES : 'image/*'} className="sr" onChange={async (e) => { const f = e.target.files?.[0]; e.target.value = ''; if (!f) return; try { setError(''); onChange(await (thumb ? thumbnail : smallPhoto)(f)) } catch (x) { setError(messageOf(x)) } }} />
        {value && <Btn look="quiet" size="small" square aria-label="Remove the photo" icon={<Trash2 size={16} />} onClick={() => onChange('')} />}</div>}
      {onChange && thumb && <small className="muted">{PICTURE_RULE}</small>}
      {error && <Notice kind="bad">{error}</Notice>}
    </div>
  )
}

export const LEVELS: [number, string][] = [[1, 'Regular'], [2, 'Level 2'], [3, 'Level 3'], [4, 'Level 4']]
type Put = (p: Partial<Client>) => void
export type Group = { title: string; children: ReactNode; className?: string }
export const Group = ({ title, children, className = '' }: Group) => <fieldset className={'group ' + className}><legend>{title}</legend>{children}</fieldset>

const webPage = (s: string) => (/^https?:\/\//i.test(s) ? s : 'https://' + s)
const Go = ({ href, off }: { href: string; off: boolean }) => (off ? <Btn size="small" disabled>Go</Btn> : <a className="btn small" href={href} target="_blank" rel="noreferrer noopener">Go<ExternalLink size={14} /></a>)

/** The left side of the window: who and where. */
export function ClientWho({ c, put, types, off, supplier }: { c: Client; put: Put; types?: string[]; off?: boolean; supplier?: boolean }) {
  const list = useId()
  const line = (k: 'company' | 'address1' | 'address2' | 'country', text: string, max: number) => <label className="line"><span>{text}</span><input className="input" maxLength={max} value={c[k]} onChange={(e) => put({ [k]: e.target.value })} /></label>
  return (
    <fieldset className="client-who" disabled={off}>
      {supplier && line('company', 'Company', 80)}
      <div className="line"><span>{supplier ? 'Contact' : 'Name'}</span><div className="pair">
        <Field label="First"><input data-first="" maxLength={60} autoComplete="off" value={c.firstName} onChange={(e) => put({ firstName: e.target.value })} /></Field>
        <Field label="Last"><input maxLength={80} autoComplete="off" value={c.lastName} onChange={(e) => put({ lastName: e.target.value })} /></Field>
        <Field label="Title" className="narrow"><input maxLength={30} placeholder="Mr" value={c.title} onChange={(e) => put({ title: e.target.value })} /></Field></div></div>
      {!supplier && line('company', 'Company', 80)}
      {line('address1', 'Address 1', 100)}
      {line('address2', 'Address 2', 100)}
      <div className="line"><span /><div className="pair">
        <Field label="City"><input maxLength={40} value={c.city} onChange={(e) => put({ city: e.target.value })} /></Field>
        <Field label="State or province"><input maxLength={40} value={c.state} onChange={(e) => put({ state: e.target.value })} /></Field>
        <Field label="Zip" className="narrow"><input maxLength={15} value={c.zip} onChange={(e) => put({ zip: e.target.value })} /></Field></div></div>
      {line('country', 'Country', 40)}
      <label className="line"><span>{supplier ? 'Type' : 'Cust. type'}</span><input className="input" list={list} maxLength={30} placeholder={supplier ? '' : 'Retail, wholesale, staff'} value={c.clientType} onChange={(e) => put({ clientType: e.target.value })} /></label>
      <datalist id={list}>{types?.map((t) => <option key={t} value={t} />)}</datalist>
      <label className="line"><span>Email</span><div className="row"><input className="input" type="email" maxLength={120} value={c.email} onChange={(e) => put({ email: e.target.value })} /><Go href={'mailto:' + c.email} off={!c.email.includes('@')} /></div></label>
      <label className="line"><span>Web site</span><div className="row"><input className="input" maxLength={120} placeholder="www.example.com" value={c.website} onChange={(e) => put({ website: e.target.value })} /><Go href={webPage(c.website)} off={!/\w\.\w/.test(c.website)} /></div></label>
    </fieldset>
  )
}

export function ClientPhones({ c, put, off }: { c: Client; put: Put; off?: boolean }) {
  const box = (k: 'phone' | 'ext' | 'fax' | 'mobile', text: string, max = 30) => <label className="line"><span>{text}</span><input className="input" inputMode="tel" maxLength={max} value={c[k]} onChange={(e) => put({ [k]: e.target.value })} /></label>
  return <Group title="Phone numbers"><fieldset className="bare" disabled={off}>{box('phone', 'Phone')}{box('ext', 'Ext.', 10)}{box('fax', 'Fax')}{box('mobile', 'Mobile')}</fieldset></Group>
}

/** What decides how much they pay. Only some roles may change it, and the others see it greyed. */
export function ClientTerms({ c, put, off, taxNames = ['Tax 1', 'Tax 2'] }: { c: Client; put: Put; off?: boolean; taxNames?: string[] }) {
  const name = useId()
  return (
    <>
      <Group title="Price level"><fieldset className="bare picks-row" disabled={off}>{LEVELS.map(([n, text]) => <label key={n} className="check"><input type="radio" name={name} checked={c.priceLevel === n} onChange={() => put({ priceLevel: n })} /><span>{text}</span></label>)}</fieldset></Group>
      <fieldset className="bare grid2 tight" disabled={off}>
        <Field label="Usual discount (%)"><PercentBox value={c.discountBp} onChange={(n) => put({ discountBp: n ?? 0 })} /></Field>
        <Field label="Reward points"><IntBox value={c.points} onChange={(n) => put({ points: n ?? 0 })} /></Field>
      </fieldset>
      <Group title="Tax exemptions"><fieldset className="bare picks-row" disabled={off}><Check checked={c.exemptTax1} onChange={(exemptTax1) => put({ exemptTax1 })}>{taxNames[0]}</Check><Check checked={c.exemptTax2} onChange={(exemptTax2) => put({ exemptTax2 })}>{taxNames[1]}</Check></fieldset></Group>
    </>
  )
}

/** The whole window, for a new client or to change one. */
export function ClientEntry({ first, terms, office, supplier, types, taxNames, onSave, onClose }: {
  first?: Client; terms: boolean; office?: boolean; supplier?: boolean; types?: string[]; taxNames?: string[]; onSave: (changes: Record<string, unknown>, id?: string) => Promise<unknown>; onClose: () => void
}) {
  const [before, setBefore] = useState<Client>(() => first ?? noClient())
  const [c, set] = useState(before)
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const [help, setHelp] = useState(false)
  const put: Put = (p) => set((x) => ({ ...x, ...p }))
  const changed = Object.keys(clientChanges(c, before)).length > 0
  const ready = clientNamed(c) && !busy
  const save = async () => {
    if (!ready) return
    setBusy(true); setError('')
    // A new one sends everything that was filled in, an old one only what changed.
    try { await onSave(clientChanges(c, c.id ? before : noClient()), c.id) } catch (x) { setError(messageOf(x)); setBusy(false) }
  }
  const fresh = () => { if (changed) { setError('Save or cancel this one first.'); return } const n = noClient(); setBefore(n); set(n) }
  const acts = { save, fresh }
  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if (e.key === 'F2') { e.preventDefault(); fresh() }
      if (e.key === 'F12') { e.preventDefault(); onClose() }
      if (e.key === 'F1') { e.preventDefault(); setHelp((h) => !h) }
    }
    window.addEventListener('keydown', key)
    return () => window.removeEventListener('keydown', key)
  })
  const what = supplier ? 'SUPPLIER ENTRY' : 'CLIENT ENTRY'
  return (
    <Modal title={c.id ? what : `NEW ${what}`} width={980} onClose={onClose} footer={<>
      <Btn look="quiet" onClick={() => setHelp(!help)}>Help <kbd>F1</kbd></Btn><span className="grow" />
      <Btn onClick={onClose}>Cancel <kbd>F12</kbd></Btn><Btn disabled={!c.id && !changed} onClick={acts.fresh}>New <kbd>F2</kbd></Btn><Btn look="primary" busy={busy} disabled={!ready} onClick={acts.save}>Save <kbd>Enter</kbd></Btn></>}>
      <form className="client-entry" noValidate onSubmit={(e) => { e.preventDefault(); void save() }}>
        {help && <div className="wide"><Notice>{supplier ? 'A company or a contact name is enough. Everything else can be filled in later.' : `A name or a company is enough. Everything else can be filled in later. ${terms ? 'The price level and the usual discount are used by the till as soon as this client is on a sale.' : 'Price level, discount, points and tax are grey because only a supervisor may change them.'}`}</Notice></div>}
        <ClientWho c={c} put={put} types={types} supplier={supplier} />
        <div className="stack">
          {!supplier && <ClientTerms c={c} put={put} off={!terms} taxNames={taxNames} />}
          <ClientPhones c={c} put={put} />
          <div className="grid2 tight">
            <Field label="Birthday"><input type="date" value={c.birthday ?? ''} onChange={(e) => put({ birthday: e.target.value || null })} /></Field>
            <Field label="Acct. no."><input maxLength={20} placeholder={c.id ? '' : supplier ? '' : 'Automatic'} disabled={!supplier && !terms} value={c.accountNo} onChange={(e) => put({ accountNo: e.target.value })} /></Field>
            {office && !supplier && <Field label="Credit limit" help="0 means no buying on credit."><MoneyBox disabled={!terms} value={c.creditLimit ?? 0} onChange={(n) => put({ creditLimit: n ?? 0 })} /></Field>}
          </div>
          {!supplier && <Field label="Ship to (if different)"><textarea className="input" rows={2} maxLength={400} value={c.shipTo} onChange={(e) => put({ shipTo: e.target.value })} /></Field>}
        </div>
        {error && <div className="wide"><Notice kind="bad">{error}</Notice></div>}
        <button type="submit" hidden />
      </form>
    </Modal>
  )
}
