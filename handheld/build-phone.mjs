// Makes SMA-Retail-Android.apk, for any phone or tablet with Android 8 or later, for the shop whose program runs on this computer: node build-phone.mjs [port]
// The app gets this computer's addresses, and the code of the certificate the program made. Make it again when the program moves to another computer.
import { execFileSync } from 'node:child_process'
import { copyFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { shopAt } from '../tools/shop-at.mjs'

const here = dirname(fileURLToPath(import.meta.url)), port = Number(process.argv.slice(2).find((a) => /^\d+$/.test(a)) ?? 5443), APK = join(here, 'SMA-Retail-Android.apk')
const { urls, code } = await shopAt(port)
console.log('Addresses in the app:', urls.join(', '))
execFileSync(process.env.JAVA_HOME ? join(process.env.JAVA_HOME, 'bin/java') : 'java', ['-cp', 'gradle/wrapper/gradle-wrapper.jar', 'org.gradle.wrapper.GradleWrapperMain', ':phone:assembleRelease', '-q', ...process.argv.includes('--offline') ? ['--offline'] : [], `-PshopUrls=${urls.join(',')}`, `-PshopCode=${code}`], { cwd: here, stdio: 'inherit' })
copyFileSync(join(here, 'phone/build/outputs/apk/release/phone-release.apk'), APK)
console.log('Made', APK)
