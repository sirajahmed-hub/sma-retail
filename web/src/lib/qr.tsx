import { useMemo } from 'react'
import qrcode from 'qrcode-generator'

/** A QR code drawn on this page. Nothing in it leaves the browser. */
export function Qr({ text, label }: { text: string; label: string }) {
  const { d, n } = useMemo(() => {
    const q = qrcode(0, 'M'); q.addData(text); q.make()
    const n = q.getModuleCount()
    let d = ''
    for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) if (q.isDark(y, x)) d += `M${x} ${y}h1v1h-1z`
    return { d, n }
  }, [text])
  return <svg viewBox={`-3 -3 ${n + 6} ${n + 6}`} width={190} height={190} role="img" aria-label={label} shapeRendering="crispEdges" style={{ background: '#fff', borderRadius: 12, flex: 'none' }}><path d={d} fill="#000" /></svg>
}
