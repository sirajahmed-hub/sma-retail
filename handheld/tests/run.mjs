// Checks the part of the app that needs no Android. Needs JDK 17 and the Gson library that the build has already downloaded.
import { execFileSync } from 'node:child_process'
import { existsSync, mkdtempSync, readdirSync, rmSync } from 'node:fs'
import { homedir, tmpdir } from 'node:os'
import { delimiter, dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const here = dirname(fileURLToPath(import.meta.url)), core = join(here, '../app/src/main/java/com/sma/retail/core')
const cache = join(process.env.GRADLE_USER_HOME ?? join(homedir(), '.gradle'), 'caches/modules-2/files-2.1/com.google.code.gson/gson/2.10')
const gson = existsSync(cache) && readdirSync(cache).map((d) => join(cache, d, 'gson-2.10.jar')).find(existsSync)
if (!gson) { console.error('Build the app once first. That downloads the Gson library.'); process.exit(1) }
const out = mkdtempSync(join(tmpdir(), 'sma-handheld-'))
const tool = (name) => (process.env.JAVA_HOME ? join(process.env.JAVA_HOME, 'bin', name) : name)
try {
  execFileSync(tool('javac'), ['-encoding', 'UTF-8', '-Xlint:all,-serial', '-d', out, '-cp', gson, ...readdirSync(core).map((f) => join(core, f)), join(here, 'CoreTest.java')], { stdio: 'inherit' })
  execFileSync(tool('java'), ['-cp', [out, gson].join(delimiter), 'CoreTest', ...process.argv.slice(2)], { stdio: 'inherit' })
} catch { process.exitCode = 1 } finally { rmSync(out, { recursive: true, force: true }) }
