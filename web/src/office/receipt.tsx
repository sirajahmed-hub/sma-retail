import { api } from '../lib/api'
import { receiptPdf } from '../lib/pdf'
import { usePrint, useTry } from '../lib/ui'
import type { Sold, Store } from '../till/engine'
import { Receipt } from '../till/Receipt'
import { useSession } from './session'
import { saveFile } from './window'

/** The receipt of a sale once more, on paper or as a file. It says that it is a copy. */
export function useReceipt() {
  const { business } = useSession()
  const { print, paper } = usePrint()
  const run = useTry()
  const copy = async (id: string) => { const { sale, store } = await api<{ sale: Sold; store: Store }>(`/sales/${id}/receipt`); return { no: sale.receiptNo, paper: <Receipt sale={sale} store={store} business={business} copy={sale.kind === 'sale'} /> } }
  return {
    paper,
    print: (id: string) => run(async () => { const c = await copy(id); print(c.no, c.paper) }),
    download: (id: string, receiptNo: string) => run(async () => saveFile(receiptNo + '.pdf', await receiptPdf((await copy(id)).paper))),
  }
}
