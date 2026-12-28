// Barcodes drawn as SVG, so they print sharp at any size.

const C128 = ('212222 222122 222221 121223 121322 131222 122213 122312 132212 221213 221312 231212 112232 122132 122231 113222 123122 123221 223211 221132 221231 213212 223112 312131 311222 321122 321221 312212 322112 322211 '
  + '212123 212321 232121 111323 131123 131321 112313 132113 132311 211313 231113 231311 112133 112331 132131 113123 113321 133121 313121 211331 231131 213113 213311 213131 311123 311321 331121 312113 312311 332111 '
  + '314111 221411 431111 111224 111422 121124 121421 141122 141221 112214 112412 122114 122411 142112 142211 241211 221114 413111 241112 134111 111242 121142 121241 114212 124112 124211 411212 421112 421211 212141 '
  + '214121 412121 111143 111341 131141 114113 114311 411113 411311 113141 114131 311141 411131 211412 211214 211232 2331112').split(' ')

/** Widths of bars and spaces in turn, starting with a bar. Null when the text cannot be a Code 128 barcode. */
export function code128(text: string): string | null {
  if (!text || text.length > 40 || !/^[ -~]+$/.test(text)) return null
  const digits = /^(\d\d)+$/.test(text)
  const values = digits ? [105, ...text.match(/../g)!.map(Number)] : [104, ...[...text].map((c) => c.charCodeAt(0) - 32)]
  const check = values.reduce((s, v, i) => s + v * Math.max(i, 1), 0) % 103
  return [...values, check, 106].map((v) => C128[v]).join('')
}

export const isEan13 = (t: string) => /^\d{13}$/.test(t) && (10 - ([...t].slice(0, 12).reduce((s, d, i) => s + Number(d) * (i % 2 ? 3 : 1), 0) % 10)) % 10 === Number(t[12])
const L = ['3211', '2221', '2122', '1411', '1132', '1231', '1114', '1312', '1213', '3112']
const PARITY = ['LLLLLL', 'LLGLGG', 'LLGGLG', 'LLGGGL', 'LGLLGG', 'LGGLLG', 'LGGGLL', 'LGLGLG', 'LGLGGL', 'LGGLGL']
export function ean13(t: string): string | null {
  if (!isEan13(t)) return null
  const left = [...t.slice(1, 7)].map((d, i) => (PARITY[Number(t[0])][i] === 'L' ? L[Number(d)] : [...L[Number(d)]].reverse().join('')))
  // The right half has the same widths as the left, with bars and spaces swapped, which follows from the middle guard.
  return ['111', ...left, '11111', ...[...t.slice(7)].map((d) => L[Number(d)]), '111'].join('')
}

// Nine elements for each character: five bars and four spaces, three of them wide. 1 is narrow, 3 is wide.
const C39 = ('0:111331311 1:311311113 2:113311113 3:313311111 4:111331113 5:311331111 6:113331111 7:111311313 8:311311311 9:113311311 A:311113113 B:113113113 C:313113111 D:111133113 E:311133111 F:113133111 G:111113313 H:311113311 I:113113311 J:111133311 '
  + 'K:311111133 L:113111133 M:313111131 N:111131133 O:311131131 P:113131131 Q:111111333 R:311111331 S:113111331 T:111131331 U:331111113 V:133111113 W:333111111 X:131131113 Y:331131111 Z:133131111 -:131111313 .:331111311 $:131313111 /:131311131 +:131113131 %:111313131 *:131131311').split(' ')
const c39 = new Map([...C39.map((x): [string, string] => [x[0], x.slice(2)]), [' ', '133111311']])

/** The barcode Retail Plus prints: capital letters, digits and - . $ / + % with a star at each end. */
export function code39(text: string): string | null {
  if (!text || text.length > 24 || text.includes('*') || ![...text].every((c) => c39.has(c))) return null
  return [...`*${text}*`].map((c) => c39.get(c)!).join('1')
}

/** A receipt printer has 8 dots to a millimetre, so the thinnest bar is 3 of them, or 2 where the paper is too narrow for that. */
export const barWidth = (units: number, paper: number) => (units * 0.375 <= paper ? units * 0.375 : units * 0.25 <= paper ? units * 0.25 : paper)

/** `paper` is the room on a receipt in millimetres. Without it the barcode fills the box it is in. */
export function Barcode({ value, height = 34, old, paper }: { value: string; height?: number; old?: boolean; paper?: number }) {
  const widths = (old ? code39(value) : null) ?? ean13(value) ?? code128(value)
  if (!widths) return <span className="mono">{value}</span>
  let x = 0, d = ''
  ;[...widths].forEach((w, i) => { if (i % 2 === 0) d += `M${x} 0h${w}v10h-${w}z`; x += Number(w) })
  return <svg viewBox={`-10 0 ${x + 20} 10`} preserveAspectRatio="none" width={paper ? barWidth(x + 20, paper) + 'mm' : '100%'} height={height} shapeRendering="crispEdges" role="img" aria-label={`Barcode ${value}`}><path d={d} fill="#000" /></svg>
}
