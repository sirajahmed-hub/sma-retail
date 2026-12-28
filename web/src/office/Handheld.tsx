import { useState } from 'react'
import { Smartphone } from 'lucide-react'
import { useApi } from '../lib/api'
import { HANDHELD, pairing, type Pairing } from '../lib/handheld'
import { Qr } from '../lib/qr'
import { Btn, Modal, Notice } from '../lib/ui'

/** Connects the app on a C72 to this server. The QR code has the address and the code of the certificate, but no password. */
export function HandheldButton() {
  const [open, setOpen] = useState(false)
  return HANDHELD && <><Btn icon={<Smartphone size={18} />} onClick={() => setOpen(true)}>Connect a C72</Btn>{open && <Connect onClose={() => setOpen(false)} />}</>
}

function Connect({ onClose }: { onClose: () => void }) {
  const { data, error } = useApi<Pairing>('/rfid/handheld')
  const code = data && pairing(data)
  return (
    <Modal title="Connect a C72" width={560} onClose={onClose} footer={<Btn look="primary" data-first onClick={onClose}>Done</Btn>}>
      <div className="stack">
        {error && <Notice kind="bad">{error}</Notice>}
        {code && <>
          <div className="row wrap" style={{ gap: 20, alignItems: 'flex-start' }}><Qr text={code} label="QR code for the app on the C72" />
            <ol className="stack tight grow" style={{ margin: 0, paddingLeft: 20, minWidth: 220 }}><li>Join the C72 to the same Wi-Fi as this computer.</li><li>Open the SMA Retail V2 app on it.</li><li>Press its scan key and aim at this code.</li><li>Sign in with your own name and password.</li></ol></div>
          <p className="small muted">Address: <span className="mono">{data.urls.join(', ')}</span></p>
          <p className="small muted">If it says there is no connection, the firewall of this computer may be in the way. Windows has to allow this program on private networks.</p></>}
        {data?.on && !code && <Notice kind="warn">This computer is not on a network now. Connect it, start the program again and open this window once more.</Notice>}
        {data && !data.on && <>
          <Notice>The address for handhelds is off. It lets the C72 reach this computer over the shop’s Wi-Fi, always encrypted.</Notice>
          <p>To turn it on, start the program with this at the end, or put it in <span className="mono">appsettings.json</span>:</p>
          <div className="card pad mono" style={{ userSelect: 'all' }}>--Handhelds https://*:5443</div>
          <p className="small muted">To try the app without Wi-Fi, connect the C72 with a USB cable. The steps are in the README, under “The C72 app”.</p></>}
      </div>
    </Modal>
  )
}
