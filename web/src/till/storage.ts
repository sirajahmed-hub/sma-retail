// What a till keeps on its own disk. A sale is written here before the customer gets a receipt,
// and is removed only when the server confirms it has it.
//
// Each till has a store of its own, so one browser can open several and never mix their sales, drawers,
// carts, receipt numbers or the people who may sign in offline. The first till set up here uses FIRST.

export type EventType = 'shift.open' | 'shift.close' | 'cash' | 'sale'
export type OutboxRow = { n?: number; id: string; type: EventType; data: Record<string, unknown>; state: 'waiting' | 'refused'; message?: string; at: string }

type Store = 'kv' | 'outbox' | 'sales'
const FIRST = 'sma-till'
let name = FIRST
let opened: Promise<IDBDatabase> | null = null

function open(): Promise<IDBDatabase> { return (opened ??= connect(name)) }
function connect(db: string) {
  return new Promise<IDBDatabase>((ok, fail) => {
    const r = indexedDB.open(db, 1)
    r.onupgradeneeded = () => {
      r.result.createObjectStore('kv')
      r.result.createObjectStore('outbox', { keyPath: 'n', autoIncrement: true })
      r.result.createObjectStore('sales', { keyPath: 'id' }).createIndex('at', 'soldAt')
    }
    r.onsuccess = () => { r.result.onclose = () => { opened = null }; ok(r.result) }
    r.onerror = () => { opened = null; fail(r.error) }
  })
}

/** Runs several reads or writes as one: all of them happen, or none do. Resolves once safely on disk. */
export async function inTx<T>(stores: Store[], mode: IDBTransactionMode, work: (s: Record<Store, IDBObjectStore>) => T): Promise<T> {
  return run(await open(), stores, mode, work)
}
function run<T>(db: IDBDatabase, stores: Store[], mode: IDBTransactionMode, work: (s: Record<Store, IDBObjectStore>) => T): Promise<T> {
  return new Promise((ok, fail) => {
    const tx = db.transaction(stores, mode, mode === 'readwrite' ? { durability: 'strict' } : undefined)
    let out: T
    tx.oncomplete = () => ok(out)
    tx.onerror = () => fail(tx.error)
    tx.onabort = () => fail(tx.error ?? new Error('This device could not save. Its storage may be full.'))
    out = work(Object.fromEntries(stores.map((s) => [s, tx.objectStore(s)])) as Record<Store, IDBObjectStore>)
  })
}

async function read<T>(store: Store, get: (s: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  let r!: IDBRequest<T>
  await inTx([store], 'readonly', (s) => { r = get(s[store]) })
  return r.result
}

export const getValue = <T,>(key: string) => read<T | undefined>('kv', (s) => s.get(key))
export const setValue = (key: string, value: unknown) => inTx(['kv'], 'readwrite', (s) => { s.kv.put(value, key) })
type Last = { id: string; db: string }
/** Goes to the till that was chosen last. Null when this browser never had a choice to make. */
export async function openLast(): Promise<string | null> {
  name = FIRST; opened = null
  const last = await getValue<Last>('last-till')
  if (last && last.db !== name) { (await open()).close(); name = last.db; opened = null }
  return last?.id ?? null
}
/** Makes this the till to open when the page starts again. Until then this page stays on the one it has. */
export async function openNext(id: string) {
  const db = await connect(FIRST)
  let first!: IDBRequest<{ id: string } | undefined>
  await run(db, ['kv'], 'readonly', (s) => { first = s.kv.get('till') })
  const last: Last = { id, db: !first.result || first.result.id === id ? FIRST : `${FIRST}-${id}` }
  await run(db, ['kv'], 'readwrite', (s) => { s.kv.put(last, 'last-till') })
  db.close()
}

export const outbox = () => read<OutboxRow[]>('outbox', (s) => s.getAll())
export const updateOutbox = (remove: number[], change: OutboxRow[] = []) => inTx(['outbox'], 'readwrite', (s) => { remove.forEach((n) => s.outbox.delete(n)); change.forEach((r) => s.outbox.put(r)) })
export const recentSales = async <T,>() => (await read<T[]>('sales', (s) => s.index('at').getAll())).reverse()
/** Receipts stay for a few days so they can be printed again without a connection. */
export const tidySales = (before: string) => inTx(['sales'], 'readwrite', (s) => {
  const r = s.sales.index('at').openCursor(IDBKeyRange.upperBound(before))
  r.onsuccess = () => { if (r.result) { r.result.delete(); r.result.continue() } }
})
