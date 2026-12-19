import { useEffect, useRef, useState } from 'react'
import { Siren, VolumeX } from 'lucide-react'
import { Btn } from './ui'

/** An item that went past a door reader and is not paid for. */
export type Alarm = { key: string; item: string; where: string; at: number }

const SECONDS = 30
/** An alarm older than this is not sounded any more when a page is opened. It still waits in the list. */
export const FRESH = 5 * 60_000
let sound: AudioContext | undefined
/** Two tones in turn, made by the browser itself. Gives back what stops them. */
function wail(): () => void {
  try {
    sound ??= new AudioContext()
    void sound.resume()
    const tone = sound.createOscillator(), loud = sound.createGain(), t = sound.currentTime
    tone.type = 'square'
    loud.gain.value = 0.14
    for (let i = 0; i < SECONDS * 2; i++) tone.frequency.setValueAtTime(i % 2 ? 660 : 990, t + i / 2)
    tone.connect(loud).connect(sound.destination)
    tone.start()
    tone.stop(t + SECONDS)
    return () => { tone.stop(); tone.disconnect() }
  } catch { return () => {} } // a browser without sound still shows the bar
}

/** The red bar over the page, with the siren. It sounds again for every new item. */
export function AlarmBar({ alarms, action, onClose }: { alarms: Alarm[]; action: string; onClose: () => void }) {
  const box = useRef<HTMLDivElement>(null)
  const stop = useRef<(() => void) | null>(null)
  const [loud, setLoud] = useState(false)
  const newest = alarms[0]
  const quiet = () => { stop.current?.(); stop.current = null; setLoud(false) }
  useEffect(() => {
    // A popover is drawn above open windows, so the bar is never hidden behind one.
    const el = box.current
    if (!newest) return
    if (el?.showPopover && !el.matches(':popover-open')) el.showPopover()
    stop.current?.()
    stop.current = wail()
    setLoud(true)
    const end = setTimeout(() => { stop.current = null; setLoud(false) }, SECONDS * 1000)
    return () => clearTimeout(end)
  }, [newest?.key]) // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => () => stop.current?.(), [])
  if (!newest) return null
  return (
    <div ref={box} popover="manual" className="alarm" role="alert">
      <Siren size={30} aria-hidden />
      <div className="grow"><b>ALARM: an item is leaving without being paid</b><span>{newest.item}, at {newest.where}{alarms.length > 1 && `, and ${alarms.length - 1} more`}</span></div>
      {loud && <Btn icon={<VolumeX size={18} />} onClick={quiet}>Stop the sound</Btn>}
      <Btn onClick={() => { quiet(); onClose() }}>{action}</Btn>
    </div>
  )
}
