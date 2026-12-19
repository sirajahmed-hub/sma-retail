import { createContext, useContext, useState, type ReactNode } from 'react'
import { addDays, dateIn } from '../lib/format'
import { Field, Seg } from '../lib/ui'

export type StoreRef = { id: string; code: string; name: string; timeZone: string; currency: string; pricesIncludeTax: boolean }
export type Me = { id: string; userName: string; fullName: string; phone: string; role: string; perms: string[]; kind: string; totpEnabled: boolean; hasPin: boolean; staffCode: string; storeId: string | null; next: 'password' | '2fa' | null; stores: StoreRef[] }
export type AppState = { setupNeeded: boolean; business: string; demo: boolean; till: { id: string; name: string } | null; tills: number; user: Me | null }

type Session = {
  me: Me; business: string; demo: boolean; stores: StoreRef[]
  /** The till this browser was set up as, if it was. */
  till: AppState['till']
  /** How many tills this browser may open. */
  tills: number
  /** The store being looked at, or '' for all of them. */
  store: string; setStore: (id: string) => void
  can: (...any: string[]) => boolean; reload: () => Promise<void>; signOut: () => Promise<void>
  /** Today in the chosen store. */
  today: string; zone: string
  /** Whether the chosen store's prices already have the tax in them. */
  taxInside: boolean
}
const Context = createContext<Session | null>(null)
export const useSession = () => useContext(Context)!

export function SessionProvider({ state, reload, signOut, children }: { state: AppState; reload: () => Promise<void>; signOut: () => Promise<void>; children: ReactNode }) {
  const me = state.user!
  const [store, set] = useState(() => { const s = localStorage.getItem('sma-store') ?? ''; return me.stores.some((x) => x.id === s) ? s : '' })
  const chosen = me.stores.find((s) => s.id === store) ?? me.stores[0]
  const zone = chosen?.timeZone ?? 'UTC'
  return (
    <Context.Provider value={{
      me, business: state.business, demo: state.demo, till: state.till, tills: state.tills, stores: me.stores, store: me.stores.length === 1 ? me.stores[0].id : store, reload, signOut, zone, today: dateIn(zone), taxInside: chosen?.pricesIncludeTax ?? true,
      setStore: (id) => { localStorage.setItem('sma-store', id); set(id) }, can: (...any) => any.some((p) => me.perms.includes(p)),
    }}>{children}</Context.Provider>
  )
}

/** Which store something belongs to. Not shown when there is only one. */
export function StoreField({ value, onChange, label = 'Store' }: { value: string; onChange: (id: string) => void; label?: string }) {
  const { stores } = useSession()
  if (stores.length < 2) return null
  return <Field label={label}><select value={value} onChange={(e) => onChange(e.target.value)}>{!stores.some((s) => s.id === value) && <option value="">Choose a store</option>}{stores.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}</select></Field>
}
export const useOneStore = () => { const { store, stores } = useSession(); return useState(store || stores[0]?.id || '') }

export type Range = { from: string; to: string }
type Preset = 'today' | 'week' | 'month' | 'custom'
export function useRange(first: Exclude<Preset, 'custom'> = 'week') {
  const { today } = useSession()
  const of = (p: Preset): Range => (p === 'today' ? { from: today, to: today } : p === 'week' ? { from: addDays(today, -6), to: today } : { from: today.slice(0, 8) + '01', to: today })
  const [preset, setPreset] = useState<Preset>(first)
  const [range, setRange] = useState<Range>(() => of(first))
  const picker = (
    <>
      <Seg label="Period" value={preset} options={[['today', 'Today'], ['week', '7 days'], ['month', 'This month'], ['custom', 'Dates']]} onChange={(p) => { setPreset(p); if (p !== 'custom') setRange(of(p)) }} />
      {preset === 'custom' && <><input className="input" type="date" aria-label="From" value={range.from} max={range.to} onChange={(e) => e.target.value && setRange({ ...range, from: e.target.value, to: e.target.value > range.to ? e.target.value : range.to })} />
        <span className="muted">to</span><input className="input" type="date" aria-label="To" value={range.to} min={range.from} onChange={(e) => e.target.value && setRange({ ...range, to: e.target.value, from: e.target.value < range.from ? e.target.value : range.from })} /></>}
    </>
  )
  return [range, picker, setRange] as const
}

export const timeZones = (): string[] => (typeof Intl.supportedValuesOf === 'function' ? Intl.supportedValuesOf('timeZone') : ['Asia/Karachi', 'Asia/Dubai', 'Asia/Riyadh', 'Europe/London'])
export function ZoneField({ value, onChange }: { value: string; onChange: (z: string) => void }) {
  const list = timeZones()
  return <Field label="Time zone" help="Decides which day a sale belongs to."><select value={value} onChange={(e) => onChange(e.target.value)}>{!list.includes(value) && <option value={value}>{value || 'Choose a time zone'}</option>}{list.map((z) => <option key={z}>{z}</option>)}</select></Field>
}
