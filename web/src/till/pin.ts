// Signing in with no connection. After a normal sign-in this device keeps a check value for the PIN,
// never the PIN. The check value is made with a key that the browser will use but never reveal, so a
// copy of the stored data cannot be used to work the PIN out on another computer.

import { getValue, setValue } from './storage'

export type Staff = { id: string; fullName: string; staffCode: string; perms: string[] }
type Saved = Staff & { salt: Uint8Array<ArrayBuffer>; check: ArrayBuffer; signedInAt: number; hours: number; fails: number; lockedUntil: number }

const TRIES = 5, LOCK = 15 * 60_000

async function deviceKey(): Promise<CryptoKey> {
  const have = await getValue<CryptoKey>('device-key')
  if (have) return have
  const key = await crypto.subtle.generateKey({ name: 'HMAC', hash: 'SHA-256' }, false, ['sign', 'verify'])
  await setValue('device-key', key)
  return key
}

async function stretch(pin: string, salt: Uint8Array<ArrayBuffer>) {
  const base = await crypto.subtle.importKey('raw', new TextEncoder().encode(pin), 'PBKDF2', false, ['deriveBits'])
  return crypto.subtle.deriveBits({ name: 'PBKDF2', hash: 'SHA-256', salt, iterations: 310_000 }, base, 256)
}

export async function remember(who: Staff, pin: string, hours: number, now = Date.now()) {
  const salt = crypto.getRandomValues(new Uint8Array(16))
  const check = await crypto.subtle.sign('HMAC', await deviceKey(), await stretch(pin, salt))
  await setValue('staff:' + who.staffCode, { ...who, salt, check, signedInAt: now, hours, fails: 0, lockedUntil: 0 } satisfies Saved)
}

/** A new name for someone this till already knows. */
export async function rename(staffCode: string, fullName: string) {
  const s = await getValue<Saved>('staff:' + staffCode)
  if (s) await setValue('staff:' + staffCode, { ...s, fullName })
}

export const forget = (staffCode: string) => setValue('staff:' + staffCode, undefined)

export async function checkOffline(staffCode: string, pin: string, now = Date.now()): Promise<Staff> {
  const s = await getValue<Saved>('staff:' + staffCode)
  if (!s) throw new Error('There is no connection, and this person has not signed in on this till before.')
  if (now - s.signedInAt > s.hours * 3_600_000 || now < s.signedInAt - 3_600_000) throw new Error(`It has been more than ${s.hours} hours since this person signed in with a connection.`)
  if (s.lockedUntil > now) throw new Error('Too many wrong tries. Wait 15 minutes or connect to the server.')
  if (!(await crypto.subtle.verify('HMAC', await deviceKey(), s.check, await stretch(pin, s.salt)))) {
    const fails = s.fails + 1
    await setValue('staff:' + staffCode, { ...s, fails: fails >= TRIES ? 0 : fails, lockedUntil: fails >= TRIES ? now + LOCK : 0 })
    throw new Error('That staff number and PIN did not match.')
  }
  if (s.fails) await setValue('staff:' + staffCode, { ...s, fails: 0 })
  return { id: s.id, fullName: s.fullName, staffCode: s.staffCode, perms: s.perms }
}
