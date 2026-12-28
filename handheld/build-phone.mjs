// Makes SMA-Retail-Android.apk, for any phone or tablet with Android 8 or later, for the shop whose program runs on this computer: node build-phone.mjs [port]
// The app gets this computer's addresses, and the code of the certificate the program made. Make it again when the program moves to another computer.
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { copyFileSync } from 'node:fs'
import { networkInterfaces } from 'node:os'
import { dirname, join } from 'node:path'
import { connect } from 'node:tls'
import { fileURLToPath } from 'node:url'

const here = dirname(fileURLToPath(import.meta.url)), port = Number(process.argv.slice(2).find((a) => /^\d+$/.test(a)) ?? 5443), APK = join(here, 'SMA-Retail-Android.apk')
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
console.log('Addresses in the app:', urls.join(', '))
execFileSync(process.env.JAVA_HOME ? join(process.env.JAVA_HOME, 'bin/java') : 'java', ['-cp', 'gradle/wrapper/gradle-wrapper.jar', 'org.gradle.wrapper.GradleWrapperMain', ':phone:assembleRelease', '-q', ...process.argv.includes('--offline') ? ['--offline'] : [], `-PshopUrls=${urls.join(',')}`, `-PshopCode=${code}`], { cwd: here, stdio: 'inherit' })
copyFileSync(join(here, 'phone/build/outputs/apk/release/phone-release.apk'), APK)
console.log('Made', APK)
