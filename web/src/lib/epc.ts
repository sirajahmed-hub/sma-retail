/** 24 to 96 hex characters: an RFID tag, however the reader chose to write it. */
export function cleanEpc(raw: string): string | null {
  const s = raw.replace(/[\s:-]/g, '').toUpperCase()
  return /^[0-9A-F]{24,96}$/.test(s) && s.length % 4 === 0 ? s : null
}
