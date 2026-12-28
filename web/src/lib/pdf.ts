import type { ReactNode } from 'react'
import { flushSync } from 'react-dom'
import { createRoot } from 'react-dom/client'

/** Dots to a millimetre: twice those of a receipt printer, so the bars of a barcode start and end on whole dots. */
const DOTS = 16
const WIDTH = 80 // the paper roll, in millimetres

/** One page with one grey picture on it. A picture shows names in every script, and needs no fonts in the file. */
export async function pdfFile(width: number, height: number, grey: Uint8Array<ArrayBuffer>): Promise<Blob> {
  const picture = new Uint8Array(await new Response(new Blob([grey]).stream().pipeThrough(new CompressionStream('deflate'))).arrayBuffer())
  const [w, h] = [width, height].map((n) => ((n / DOTS / 25.4) * 72).toFixed(2))
  const place = `q ${w} 0 0 ${h} 0 0 cm /P Do Q`
  const parts: (string | Uint8Array<ArrayBuffer>)[] = ['%PDF-1.4\n'], starts: number[] = []
  const size = () => parts.reduce((n, p) => n + p.length, 0) // every text in here is plain ASCII
  const object = (...body: (string | Uint8Array<ArrayBuffer>)[]) => { starts.push(size()); parts.push(`${starts.length} 0 obj\n`, ...body, '\nendobj\n') }
  object('<< /Type /Catalog /Pages 2 0 R >>')
  object('<< /Type /Pages /Kids [3 0 R] /Count 1 >>')
  object(`<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${w} ${h}] /Contents 4 0 R /Resources << /XObject << /P 5 0 R >> >> >>`)
  object(`<< /Length ${place.length} >>\nstream\n${place}\nendstream`)
  object(`<< /Type /XObject /Subtype /Image /Width ${width} /Height ${height} /ColorSpace /DeviceGray /BitsPerComponent 8 /Filter /FlateDecode /Length ${picture.length} >>\nstream\n`, picture, '\nendstream')
  const table = size()
  parts.push(`xref\n0 ${starts.length + 1}\n0000000000 65535 f \n`, ...starts.map((s) => `${String(s).padStart(10, '0')} 00000 n \n`), `trailer\n<< /Size ${starts.length + 1} /Root 1 0 R >>\nstartxref\n${table}\n%%EOF\n`)
  return new Blob(parts, { type: 'application/pdf' })
}

/** Draws what the browser laid out: its words, its lines and its barcodes, each where it stands on the page. */
function draw(page: HTMLElement): { width: number; height: number; grey: Uint8Array<ArrayBuffer> } {
  const box = page.getBoundingClientRect(), width = WIDTH * DOTS, scale = width / box.width, height = Math.ceil(box.height * scale)
  const canvas = document.createElement('canvas')
  canvas.width = width; canvas.height = height
  const g = canvas.getContext('2d', { willReadFrequently: true })!
  g.fillStyle = '#fff'; g.fillRect(0, 0, width, height)
  g.fillStyle = g.strokeStyle = '#000'
  g.scale(scale, scale)
  const words = document.createTreeWalker(page, NodeFilter.SHOW_TEXT), range = document.createRange()
  const put = (text: Text, from: number, to: number) => {
    range.setStart(text, from); range.setEnd(text, to)
    // A word longer than the paper stands on two lines, so its letters are placed one by one.
    if (to - from > 1 && range.getClientRects().length > 1) { for (let i = from; i < to; i++) put(text, i, i + 1); return }
    const r = range.getBoundingClientRect()
    if (r.width) g.fillText(text.data.slice(from, to), r.left - box.left, r.top - box.top + g.measureText('x').fontBoundingBoxAscent, r.width)
  }
  while (words.nextNode()) {
    const text = words.currentNode as Text, s = getComputedStyle(text.parentElement!)
    g.font = `${s.fontWeight} ${s.fontSize} ${s.fontFamily}`
    for (const m of text.data.matchAll(/\S+/g)) put(text, m.index, m.index + m[0].length)
  }
  g.setLineDash([3, 2])
  for (const line of page.querySelectorAll('hr')) { const r = line.getBoundingClientRect(), y = r.top - box.top + 0.5; g.beginPath(); g.moveTo(r.left - box.left, y); g.lineTo(r.right - box.left, y); g.stroke() }
  for (const svg of page.querySelectorAll('svg')) {
    const r = svg.getBoundingClientRect(), v = svg.viewBox.baseVal, x = Math.round((r.width * scale) / v.width * 100) / 100, y = (r.height * scale) / v.height
    g.setTransform(x, 0, 0, y, Math.round((r.left - box.left) * scale) - v.x * x, (r.top - box.top) * scale - v.y * y)
    for (const p of svg.querySelectorAll('path')) g.fill(new Path2D(p.getAttribute('d')!))
  }
  const { data } = g.getImageData(0, 0, width, height), grey = new Uint8Array(width * height)
  for (let i = 0; i < grey.length; i++) grey[i] = data[i * 4]
  return { width, height, grey }
}

/** A receipt as a PDF of the width of the paper roll. */
export async function receiptPdf(receipt: ReactNode): Promise<Blob> {
  const page = document.createElement('div')
  page.className = 'receipt-page'
  document.body.append(page)
  const root = createRoot(page)
  try {
    flushSync(() => root.render(receipt))
    const { width, height, grey } = draw(page)
    return await pdfFile(width, height, grey)
  } finally { root.unmount(); page.remove() }
}
