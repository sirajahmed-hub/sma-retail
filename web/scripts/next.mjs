// Runs Next.js, and turns a build into the files the ASP.NET Core server sends.
//   node scripts/next.mjs dev      pages that change as you edit them. The server must be running on port 5280.
//   node scripts/next.mjs build    writes ../server/wwwroot, or the folder named after it
import { spawnSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { cpSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { dirname, join, relative, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const web = join(dirname(fileURLToPath(import.meta.url)), '..')
const [what = 'build', to = '../server/wwwroot'] = process.argv.slice(2)
// Next.js reports how it is used to its makers unless it is told not to.
const env = { ...process.env, NEXT_TELEMETRY_DISABLED: '1' }
const run = spawnSync(process.execPath, [join(web, 'node_modules/next/dist/bin/next'), what, ...(what === 'dev' ? ['--port', '5282', '--hostname', 'localhost'] : [])], { cwd: web, stdio: 'inherit', env })
if (run.status !== 0 || what !== 'build') process.exit(run.status ?? 1)

const out = join(web, 'out')
const files = () => readdirSync(out, { recursive: true, withFileTypes: true }).filter((f) => f.isFile()).map((f) => '/' + relative(out, join(f.parentPath, f.name)).replaceAll('\\', '/'))
const hash = (s) => createHash('sha256').update(s).digest('hex').slice(0, 16)

// On Windows, Next.js puts the parts of a page in folders, but the browser asks for them by one flat name:
// __next.x/sales/__PAGE__.txt is asked for as __next.x.sales.__PAGE__.txt.
const apart = new Set()
for (const file of files()) {
  const part = /^(.*\/__next\.[^/]+)\/(.+)$/.exec(file)
  if (!part) continue
  renameSync(join(out, file), join(out, part[1] + '.' + part[2].replaceAll('/', '.')))
  apart.add(part[1])
}
for (const folder of apart) rmSync(join(out, folder), { recursive: true })

// Next.js writes small scripts inside each page. The server allows scripts from files only, which is what stops an
// injected script from running, so they are moved to files instead of loosening that rule.
mkdirSync(join(out, '_next/static/page'), { recursive: true })
const needs = {}
for (const page of files().filter((f) => f.endsWith('.html'))) {
  needs[page] = []
  const html = readFileSync(join(out, page), 'utf8').replace(/<script(?![^>]*\ssrc=)([^>]*)>([\s\S]*?)<\/script>/g, (_, attributes, code) => {
    const file = `/_next/static/page/${hash(code)}.js`
    writeFileSync(join(out, file), code)
    needs[page].push(file)
    return `<script${attributes} src="${file}"></script>`
  })
  if (/\sstyle="/.test(html) || /<style[\s>]/.test(html)) throw new Error(`${page} has styles inside the page. The server would block them.`)
  writeFileSync(join(out, page), html)
}

// What the till needs to open with no connection: its own page, the office's front page and everything both are made of.
const keep = ['/', '/till', '/theme.js', '/icon.svg', '/app.webmanifest', ...new Set([...needs['/index.html'], ...needs['/till.html'], ...files().filter((f) => f.startsWith('/_next/static/') && !f.startsWith('/_next/static/page/') && !f.endsWith('.map'))])]
const version = hash(keep.join('|') + readFileSync(join(out, 'till.html')) + readFileSync(join(out, 'index.html')))
// A page that stays open compares this with what the service worker saved last, to know that it is an old one.
for (const page of Object.keys(needs)) writeFileSync(join(out, page), readFileSync(join(out, page), 'utf8').replace('</head>', `<meta name="app-version" content="${version}"/></head>`))
writeFileSync(join(out, 'sw.js'), readFileSync(join(web, 'src/sw.js'), 'utf8').replace('__VERSION__', version).replace('["__FILES__"]', () => JSON.stringify(keep)))

const target = resolve(web, to)
rmSync(target, { recursive: true, force: true })
cpSync(out, target, { recursive: true })
rmSync(out, { recursive: true })
console.log(`${Object.keys(needs).length} pages, ${keep.length} files kept for offline use, written to ${target}`)
