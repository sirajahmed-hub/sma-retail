// Where the shop's program on this computer can be reached from the rest of the network, and the code of the certificate it made. The apps for phones and tills are made with it.
import { createHash } from 'node:crypto'
import { networkInterfaces } from 'node:os'
import { connect } from 'node:tls'

export async function shopAt(port) {
  // Asked on this very computer, so nobody can stand in between.
  const code = await new Promise((ok, no) => {
    const s = connect({ host: '127.0.0.1', port, rejectUnauthorized: false, timeout: 8000 }, () => { ok(createHash('sha256').update(s.getPeerCertificate().raw).digest('hex').toUpperCase()); s.end() })
    s.on('error', () => no(new Error(`Nothing answers on port ${port}. Start SMA Retail first.`)))
  })
  const own = (ip) => /^(10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.)/.test(ip)
  // Phones are on the Wi-Fi, so that address comes first.
  const urls = Object.entries(networkInterfaces()).sort(([a], [b]) => Number(/wi-?fi|wlan/i.test(b)) - Number(/wi-?fi|wlan/i.test(a)))
    .flatMap(([, l]) => l).filter((a) => a.family === 'IPv4' && !a.internal && own(a.address)).map((a) => `https://${a.address}:${port}`)
  if (!urls.length) throw new Error('This computer is not on a network.')
  return { urls, code }
}
