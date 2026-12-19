// Pretends to be a fixed RFID reader, so the RFID screens can be tried without one.
//
//   node tools/rfid-sim.mjs --key <reader key> EPC [EPC ...]        send these tags once
//   node tools/rfid-sim.mjs --key <reader key> --every 1 EPC ...    keep sending them, like a reader with items on its pad
//
// The key is shown once when a reader is added in the office: Stock, RFID, Readers.
// It can also come from the RFID_READER_KEY environment variable, which keeps it out of the command history.
// --server sets another address. The default is http://localhost:5280.

const args = process.argv.slice(2)
const take = (name, otherwise) => {
  const i = args.indexOf(name)
  return i < 0 ? otherwise : args.splice(i, 2)[1]
}
const server = take('--server', 'http://localhost:5280').replace(/\/$/, '')
const key = take('--key', process.env.RFID_READER_KEY)
const every = Number(take('--every', 0))
const epcs = args.map((a) => a.replace(/[^0-9a-fA-F]/g, '').toUpperCase()).filter(Boolean)

if (!key || epcs.length === 0 || Number.isNaN(every)) {
  console.error('Use: node tools/rfid-sim.mjs --key <reader key> [--every seconds] [--server address] EPC [EPC ...]')
  process.exit(2)
}

async function send() {
  const reads = epcs.map((epc) => ({ epc, rssi: -45 - Math.floor(Math.random() * 20) }))
  const r = await fetch(server + '/api/rfid/reads', {
    method: 'POST', headers: { 'content-type': 'application/json', 'x-reader-key': key, 'x-sma-request': '1' }, body: JSON.stringify({ reads }),
  })
  const text = await r.text()
  console.log(new Date().toLocaleTimeString(), r.status, text.slice(0, 300))
  return r.ok
}

const ok = await send()
if (every) setInterval(() => send().catch((e) => console.error('No answer from the server:', e.message)), every * 1000)
else if (!ok) process.exitCode = 1
