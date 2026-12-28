// A pretend D2184B RFID reader, for trying the system without one. It answers on this computer only, at 127.0.0.1:4001.
//   node tools/d2184-sim.mjs [--port 4001] EPC EPC ...
// Type an EPC and Enter to lay that tag in front of antenna 1, or to take it away again. "4:EPC" is antenna 4. Antennas 1 to 4 are connected, or only some with "--antennas 1,4".
import { createServer } from 'node:net'
import { createInterface } from 'node:readline'

const args = process.argv.slice(2), at = args.indexOf('--port')
const port = at < 0 ? 4001 : Number(args.splice(at, 2)[1])
const on = args.indexOf('--antennas'), plugged = on < 0 ? [1, 2, 3, 4] : args.splice(on, 2)[1].split(',').map(Number)
/** "1:EPC", the antenna and the tag before it. */
const clean = (s) => { const [, a = '1', t] = /^(?:([1-4]):)?((?:[0-9A-F]{4})+)$/.exec(s.trim().toUpperCase()) ?? []; return t ? `${a}:${t}` : null }
const tags = new Set(args.map(clean).filter(Boolean))

/** A0, length, address, command, data, checksum. */
const message = (command, ...data) => { const b = [0xa0, data.length + 3, 0x01, command, ...data]; return Buffer.from([...b, (256 - (b.reduce((x, y) => x + y, 0) & 255)) & 255]) }

let kept = [30, 30, 30, 30], said = ''
createServer((line) => {
  let came = Buffer.alloc(0), antenna = 0
  const say = (text) => { if (said !== text) console.log(said = text) }
  console.log('Something connected.')
  line.on('data', (d) => {
    came = Buffer.concat([came, d])
    while (came.length >= 2 && came.length >= came[1] + 2) {
      const [, length, , command, value] = came, came0 = came
      came = came.subarray(length + 2)
      if (command === 0x72) line.write(message(command, 6, 9)) // firmware
      else if (command === 0x66) { say(`Power ${value} dBm`); line.write(message(command, value < 20 ? 0x48 : 0x10)) } // power for a while
      else if (command === 0x76) { kept = [...came0.subarray(4, length + 1)]; if (kept.length === 1) kept = Array(4).fill(kept[0]); console.log(`Keeps ${kept.join(', ')} dBm`); line.write(message(command, 0x10)) }
      else if (command === 0x77) line.write(message(command, ...(new Set(kept).size === 1 ? [kept[0]] : kept)))
      else if (command === 0x7a) line.write(message(command, 0x10)) // beep
      else if (command === 0x61) { console.log(came0[5] ? `Siren on output ${value}: ON` : `Siren on output ${value}: off`); line.write(message(command, 0x10)) }
      else if (command === 0x79) line.write(message(command, 1, 7, 57)) // 902 to 927 MHz
      else if (command === 0x7e) line.write(message(command, plugged.includes(antenna + 1) ? 22 : 1)) // how well an antenna fits, in dB
      else if (command === 0x74) { antenna = value; line.write(message(command, antenna > 3 ? 0x47 : 0x10)) }
      else if (command === 0x89) {
        const here = [...tags].filter((t) => t.startsWith(`${antenna + 1}:`))
        for (const t of here) line.write(message(command, antenna, 0x30, 0x00, ...Buffer.from(t.slice(2), 'hex'), 79))
        line.write(message(command, antenna, 0, 40, 0, 0, 0, here.length))
      }
    }
  })
  line.on('error', () => {})
  line.on('close', () => console.log('It disconnected.'))
}).listen(port, '127.0.0.1', () => console.log(`A pretend D2184B is at 127.0.0.1:${port} with ${tags.size} tags in front of it.`))

createInterface({ input: process.stdin }).on('line', (l) => {
  const t = clean(l)
  if (!t) return console.log('That is not an EPC.')
  if (!tags.delete(t)) tags.add(t)
  console.log(`${tags.has(t) ? 'Laid down' : 'Taken away'}. ${tags.size} tags now.`)
})
