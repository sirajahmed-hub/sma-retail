const two = new Intl.NumberFormat('en-PK', { minimumFractionDigits: 2, maximumFractionDigits: 2 })
const none = new Intl.NumberFormat('en-PK', { maximumFractionDigits: 0 })
const three = new Intl.NumberFormat('en-PK', { maximumFractionDigits: 3 })
const short = new Intl.NumberFormat('en', { notation: 'compact', maximumFractionDigits: 1 })

/** Whole rupees are shown without decimals; anything else shows both paisa digits. */
export const money = (paisa: number) => (paisa < 0 ? '−' : '') + (paisa % 100 === 0 ? none : two).format(Math.abs(paisa) / 100)
export const rs = (paisa: number, currency = 'Rs') => (paisa < 0 ? '−' : '') + currency + ' ' + money(Math.abs(paisa))
export const rsShort = (paisa: number) => (Math.abs(paisa) >= 1_000_000 ? (paisa < 0 ? '−' : '') + 'Rs ' + short.format(Math.abs(paisa) / 100) : rs(paisa))
export const qty = (q: number) => (q < 0 ? '−' : '') + three.format(Math.abs(q) / 1000)
export const count = (n: number) => none.format(n)
/** The page numbers to press under a list, with null for a gap: 1 … 6 7 8 … 13. Pages are counted from 0 everywhere else. */
export function pageNumbers(page: number, pages: number): (number | null)[] {
  const near = [0, page - 1, page, page + 1, pages - 1, ...(page < 3 ? [1, 2, 3] : []), ...(page > pages - 4 ? [pages - 4, pages - 3, pages - 2] : [])]
  const list = [...new Set(near)].filter((p) => p >= 0 && p < pages).sort((a, b) => a - b)
  return list.flatMap((p, i) => (i > 0 && p - list[i - 1] > 1 ? [null, p] : [p]))
}
export const percent = (bp: number) => three.format(bp / 100) + '%'

/** "1,250.50" typed by a person becomes 125050. Null when it is not a number. */
export function parseMoney(text: string): number | null {
  const t = text.replace(/[,\s]|rs\.?/gi, '')
  if (!/^-?\d{0,10}(\.\d{0,2})?$/.test(t) || !/\d/.test(t)) return null
  return Math.round(Number(t) * 100)
}
export function parseQty(text: string): number | null {
  const t = text.replace(/[,\s]/g, '')
  if (!/^-?\d{0,6}(\.\d{0,3})?$/.test(t) || !/\d/.test(t)) return null
  return Math.round(Number(t) * 1000)
}
export function parsePercent(text: string): number | null {
  const t = text.replace(/[%\s]/g, '')
  if (!/^\d{0,3}(\.\d{0,2})?$/.test(t) || !/\d/.test(t)) return null
  return Math.round(Number(t) * 100)
}

const opts = (zone?: string) => (zone ? { timeZone: zone } : {})
export const dateTime = (iso: string, zone?: string) => new Date(iso).toLocaleString('en-GB', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit', ...opts(zone) })
/** With the year, for paper that is kept. */
export const dateTimeYear = (iso: string, zone?: string) => new Date(iso).toLocaleString('en-GB', { day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit', ...opts(zone) })
export const time = (iso: string, zone?: string) => new Date(iso).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit', ...opts(zone) })
/** A plain calendar date such as 2026-12-18, with no time zone involved. */
export const day = (d: string, long = false) =>
  new Date(d + 'T00:00:00Z').toLocaleDateString('en-GB', { timeZone: 'UTC', day: 'numeric', month: 'short', ...(long ? { weekday: 'long', year: 'numeric' } : { year: 'numeric' }) })
/** Today's date on the store's own clock. */
export const dateIn = (zone: string, at = new Date()) => new Intl.DateTimeFormat('en-CA', { timeZone: zone, year: 'numeric', month: '2-digit', day: '2-digit' }).format(at)
export const addDays = (d: string, n: number) => { const x = new Date(d + 'T00:00:00Z'); x.setUTCDate(x.getUTCDate() + n); return x.toISOString().slice(0, 10) }
export function ago(iso: string | null | undefined) {
  if (!iso) return 'never'
  const m = Math.round((Date.now() - new Date(iso).getTime()) / 60000)
  if (m < 2) return 'just now'
  if (m < 60) return `${m} minutes ago`
  const h = Math.round(m / 60)
  if (h < 48) return h === 1 ? '1 hour ago' : `${h} hours ago`
  return `${Math.round(h / 24)} days ago`
}

export const methodName: Record<string, string> = { cash: 'Cash', card: 'Card', wallet: 'Mobile wallet', cheque: 'Cheque', bank: 'Bank transfer', account: 'On credit', points: 'Points' }
export const cardName: Record<string, string> = { visa: 'Visa', mastercard: 'Mastercard', amex: 'Amex', discover: 'Discover', store: 'Store card', other: 'Other' }
export const flagText: Record<string, string> = {
  price: 'A price was changed without approval', discount: 'A discount was given without approval', totals: 'The till worked out a different total from the server',
  tax: 'The tax was taken off, or its rate differs from the current one', stock: 'Sold more than was in stock', expired: 'Only expired stock was left', rfid: 'An RFID tag was already sold or did not match',
  untagged: 'An RFID item was sold without its tag', serial: 'It was sold without saying which serial number', credit: 'The customer went over their credit limit', points: 'More points were used than the customer had',
  staff: 'The cashier on the sale does not match', time: "The till's clock was wrong",
}
export const flagShort: Record<string, string> = { price: 'Price', discount: 'Discount', totals: 'Total', tax: 'Tax', stock: 'Stock', expired: 'Expired', rfid: 'RFID', untagged: 'No tag', serial: 'No serial number', credit: 'Credit', points: 'Points', staff: 'Cashier', time: 'Clock' }
/** Every word typed must be somewhere in the text. A comma separates words too, because items are shown as "Bath soap, Rose". */
export const matches = (typed: string, ...text: (string | null | undefined)[]) => {
  const all = text.join(' ').toLowerCase()
  return typed.toLowerCase().split(/[\s,]+/).every((w) => all.includes(w))
}
export const plural = (n: number, one: string, many = one + 's') => `${count(n)} ${n === 1 ? one : many}`
