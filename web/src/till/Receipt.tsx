import { Barcode } from '../lib/barcode'
import { cardName, dateTimeYear, methodName, money, percent, plural, qty } from '../lib/format'
import type { Sold, Store } from './engine'

export function Receipt({ sale, store, business, copy }: { sale: Sold; store: Store; business: string; copy?: boolean }) {
  const rates = [...new Set(sale.lines.map((l) => l.taxBp))].filter((b) => b > 0).sort((a, b) => a - b)
  const back = sale.kind === 'return'
  const place = [store.address, store.address2, [store.city, store.state, store.zip].filter(Boolean).join(', '), store.country].filter(Boolean)
  // What is weighed counts as one piece.
  const pieces = sale.lines.reduce((n, l) => n + (l.qty % 1000 ? 1 : Math.abs(l.qty) / 1000), 0)
  // The message of an item is printed once, however many lines it is on.
  const said = [...new Set(sale.lines.map((l) => l.message).filter(Boolean))]
  return (
    <div className="receipt">
      <h2>{business}</h2>
      <div className="c">{store.name}{place.map((p) => <div key={p}>{p}</div>)}{store.phone && <div>Tel {store.phone}</div>}{store.fax && <div>Fax {store.fax}</div>}{store.taxNumber && <div>Tax no. {store.taxNumber}</div>}</div>
      <hr />
      <div className="c t">{sale.voided ? 'VOID' : back ? 'Return' : copy ? 'Sales receipt (copy)' : 'Sales receipt'}</div>
      <div className="r"><span>Receipt no.</span><b>{sale.receiptNo}</b></div>
      <div className="r"><span>Date</span><b>{dateTimeYear(sale.soldAt, store.timeZone)}</b></div>
      {sale.till && <div className="r"><span>Till</span><b>{sale.till}</b></div>}
      <div className="r"><span>Cashier</span><b>{sale.cashier}</b></div>
      {sale.customer && !sale.billTo && <div className="r"><span>Customer</span><b>{sale.customer}</b></div>}
      {sale.billTo && <div style={{ whiteSpace: 'pre-line', marginTop: 4 }}><b>Bill to</b><br />{sale.billTo}</div>}
      {sale.shipTo && <div style={{ whiteSpace: 'pre-line', marginTop: 4 }}><b>Ship to</b><br />{sale.shipTo}</div>}
      <hr />
      <div className="r h"><b>Item</b><b>Amount</b></div>
      {sale.lines.map((l) => (
        <div key={l.id} className="i">
          <div>{l.description}</div>
          {l.serials && <div>&nbsp; Serial no. {l.serials}</div>}
          <div className="r"><span>&nbsp; {qty(l.qty)} × {money(l.unitPrice)}</span><span>{money(l.total + (store.pricesIncludeTax ? l.discount : l.discount - l.tax))}</span></div>
          {l.discount !== 0 && <div className="r"><span>&nbsp; {l.discountName || 'Discount'}</span><span>{money(-l.discount)}</span></div>}
        </div>
      ))}
      <hr />
      <div className="r"><span>{plural(sale.lines.length, 'item')}</span><span>{plural(pieces, 'piece')}</span></div>
      {/* As on the till's screen and in Retail Plus: subtotal, then the tax, then the total. */}
      {rates.length > 0 && <div className="r"><span>{store.pricesIncludeTax ? 'Subtotal before tax' : 'Subtotal'}</span><span>{money(sale.total - sale.tax)}</span></div>}
      {rates.map((b) => <div className="r" key={b}><span>Tax {percent(b)}</span><span>{money(sale.lines.filter((l) => l.taxBp === b).reduce((n, l) => n + l.tax, 0))}</span></div>)}
      {sale.rounding !== 0 && <div className="r"><span>Rounding</span><span>{money(sale.rounding)}</span></div>}
      <div className="r t"><span>Total</span><span>{store.currency} {money(sale.total + sale.rounding)}</span></div>
      {sale.payments.map((p, i) => <div className="r" key={i}><span>{p.card ? cardName[p.card] ?? 'Card' : methodName[p.method]}{p.reference && ` (${p.reference})`}</span><span>{money(p.method === 'cash' && sale.tendered ? sale.tendered : p.amount)}</span></div>)}
      {!!sale.change && <div className="r"><span>Change</span><span>{money(sale.change)}</span></div>}
      {sale.discount !== 0 && <><hr /><div className="r"><span>{back ? 'Discount taken back' : 'You saved'}</span><span>{money(Math.abs(sale.discount))}</span></div></>}
      {(sale.note || said.length > 0) && <><hr />{sale.note && <div>{sale.note}</div>}{said.map((m) => <div key={m}>{m}</div>)}</>}
      {store.receiptFooter && <><hr /><div className="c">{store.receiptFooter}</div></>}
      {/* Scanned at the till, this opens the receipt: to print it again or to take items back. */}
      <div className="c code"><Barcode value={sale.receiptNo} height={42} paper={72} /><div>{sale.receiptNo}</div></div>
    </div>
  )
}
