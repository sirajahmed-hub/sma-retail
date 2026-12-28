// Checks the part of the app that needs no Android. Needs JDK 17. An address and a code may follow, to knock at a real server as well.
import { execFileSync } from 'node:child_process'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const here = dirname(fileURLToPath(import.meta.url)), out = mkdtempSync(join(tmpdir(), 'sma-phone-'))
const tool = (name) => (process.env.JAVA_HOME ? join(process.env.JAVA_HOME, 'bin', name) : name)
try {
  execFileSync(tool('javac'), ['-encoding', 'UTF-8', '-Xlint:all,-serial', '-d', out, join(here, '../src/main/java/com/sma/retail/phone/core/Server.java'), join(here, 'ServerTest.java')], { stdio: 'inherit' })
  execFileSync(tool('java'), ['-cp', out, 'ServerTest', ...process.argv.slice(2)], { stdio: 'inherit' })
} catch { process.exitCode = 1 } finally { rmSync(out, { recursive: true, force: true }) }
