// The codes Retail Plus could read, besides plain stock codes and barcodes.

/** What a scanner or a person typed, ready to look up. Some Code 39 scanners also send the stars that start and end the barcode. */
export const cleanCode = (raw: string) => { const t = raw.trim().toUpperCase(); return /^\*.+\*$/.test(t) ? t.slice(1, -1).trim() : t }

/**
 * A label from a shop scale: UPC "Type 2", for things with a different weight each time.
 * 2 AAAAA C DDDD E: the five-digit stock code, a digit that is not used, the price, and a check digit.
 * Scanners that send every barcode as 13 digits put a 0 in front.
 */
export function scaleLabel(raw: string): { code: string; price: number } | null {
  const d = /^02\d{11}$/.test(raw.trim()) ? raw.trim().slice(1) : raw.trim()
  if (!/^2\d{11}$/.test(d)) return null
  const sum = [...d.slice(0, 11)].reduce((s, c, i) => s + Number(c) * (i % 2 ? 1 : 3), 0)
  return (10 - (sum % 10)) % 10 === Number(d[11]) ? { code: d.slice(1, 6), price: Number(d.slice(7, 11)) } : null
}
