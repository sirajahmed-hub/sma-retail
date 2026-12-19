import { useState, type ReactNode } from 'react'
import { useApi } from '../lib/api'
import { addDays } from '../lib/format'
import { Field, FormModal, MoneyBox, useToast } from '../lib/ui'
import { StoreField, useOneStore, useSession } from './session'

export type Account = { id: string; name: string; kind: string; storeId: string | null; active: boolean }
export type Paid = { storeId: string; accountId: string; amount: number; date: string; method: string; reference: string; note: string }
const methods: [string, string][] = [['cash', 'Cash'], ['card', 'Card'], ['wallet', 'Mobile wallet'], ['cheque', 'Cheque'], ['bank', 'Bank transfer']]

/** Money in from a client or out to a supplier. It always names the account it moves through. */
export function PaymentDialog({ title, owed, reference, how, reason, action = 'Record payment', children, onClose, save }: { title: string; owed: number; reference?: boolean; how?: boolean; reason?: boolean; action?: string; children?: ReactNode; onClose: () => void; save: (b: Paid) => Promise<unknown> }) {
  const { today } = useSession()
  const { data: accounts } = useApi<Account[]>('/money/accounts')
  const [storeId, setStoreId] = useOneStore()
  const [accountId, setAccount] = useState('')
  const [amount, setAmount] = useState<number | null>(owed)
  const [date, setDate] = useState(today)
  const [method, setMethod] = useState('cash')
  const [ref, setRef] = useState('')
  const say = useToast()
  const here = accounts?.filter((a) => a.active && (!a.storeId || a.storeId === storeId)) ?? []
  return (
    <FormModal title={title} action={action} look="gold" width={480} onClose={onClose} disabled={!amount || !accountId || !storeId || (reason && !ref.trim())} save={async () => { await save({ storeId, accountId, amount: amount!, date, method, reference: ref.trim(), note: ref.trim() }); say(reason ? 'Refund recorded' : 'Payment recorded') }}>
      <p className="muted">This records {reason ? 'money you gave back' : 'a payment you have made or received'}. It does not move any money itself.</p>
      <div className="grid2"><Field label="Amount"><MoneyBox data-first value={amount} onChange={setAmount} /></Field>
        {how && <Field label="Method"><select value={method} onChange={(e) => setMethod(e.target.value)}>{methods.map(([k, t]) => <option key={k} value={k}>{t}</option>)}</select></Field>}
        <Field label="Date"><input type="date" value={date} max={addDays(today, 1)} onChange={(e) => setDate(e.target.value)} /></Field></div>
      <StoreField value={storeId} onChange={setStoreId} />
      <Field label={reason ? 'Paid from' : 'Account'}><select value={accountId} onChange={(e) => setAccount(e.target.value)}><option value="">Choose an account</option>{here.map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}</select></Field>
      {children}
      <Field label={reason ? 'Reason' : reference ? 'Reference (optional)' : 'Note (optional)'}><input maxLength={60} value={ref} onChange={(e) => setRef(e.target.value)} /></Field>
    </FormModal>
  )
}
