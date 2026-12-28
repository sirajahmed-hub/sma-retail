// Makes "SMA Retail Till.exe": the till as a program of its own, for the shop whose program runs on this computer: node build-till.mjs [port] [--out file]
// It works on this computer and on any other Windows 10 or 11 in the shop's network. It gets this computer's addresses and the code of the certificate the program made,
// so make it again when the program moves to another computer.
import { execFileSync } from 'node:child_process'
import { existsSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { shopAt } from '../tools/shop-at.mjs'

const here = dirname(fileURLToPath(import.meta.url)), args = process.argv.slice(2), said = (name, or) => (args.includes(name) ? args[args.indexOf(name) + 1] : or)
const { urls, code } = await shopAt(Number(args.find((a) => /^\d+$/.test(a)) ?? 5443))
// --home and --here are for trying it out with another copy of the program.
const home = said('--home', resolve(here, '..')), out = resolve(said('--out', join(here, 'SMA Retail Till.exe')))
const csc = join(process.env.WINDIR ?? 'C:/Windows', 'Microsoft.NET/Framework64/v4.0.30319/csc.exe')
if (!existsSync(csc)) throw new Error('This needs Windows, with its .NET Framework 4.')
const text = (s) => '@"' + s.replaceAll('"', '""') + '"', dir = mkdtempSync(join(tmpdir(), 'sma-till-')), shop = join(dir, 'Shop.cs')
try {
  writeFileSync(shop, `static class Shop { public const string Folder = ${text(home)}, Here = ${text(said('--here', 'http://localhost:5280'))}, Code = "${code}"; public static readonly string[] Addresses = { ${urls.map(text).join(', ')} }; }`)
  execFileSync(csc, ['/nologo', '/target:winexe', '/platform:anycpu', '/optimize+', '/warn:4', `/win32icon:${join(here, 'till.ico')}`, `/win32manifest:${join(here, 'till.manifest')}`, `/out:${out}`, '/r:System.dll', '/r:System.Core.dll', '/r:System.Drawing.dll', '/r:System.Windows.Forms.dll', join(here, 'Till.cs'), shop], { stdio: 'inherit' })
} finally { rmSync(dir, { recursive: true, force: true }) }
console.log('Made', out, 'for', urls.join(', '))
