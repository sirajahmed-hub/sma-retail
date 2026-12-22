let sound: AudioContext | undefined
/** The one way out to the loudspeaker. A browser plays nothing before the first click on the page. */
export function speaker(): AudioContext {
  sound ??= new AudioContext()
  void sound.resume()
  return sound
}

/** The tags of a full basket answer one after the other, the weak ones last. Within this time they belong to the same bulk read. */
export const BULK = 2000
/** Tells when a bulk read starts: yes for its first tag, no for those that follow. */
export function bulkStarts() {
  let last = -Infinity
  return (now: number) => { const first = now - last > BULK; last = now; return first }
}

/** One short beep, as at any shop counter. */
export function beep() {
  try {
    const out = speaker(), asked = performance.now()
    void out.resume().then(() => {
      if (performance.now() - asked > 500) return // the page was not clicked yet. A beep long afterwards says nothing.
      const tone = out.createOscillator(), loud = out.createGain(), t = out.currentTime
      tone.frequency.value = 1800
      loud.gain.setValueAtTime(0.2, t)
      loud.gain.setValueAtTime(0.2, t + 0.1)
      loud.gain.linearRampToValueAtTime(0, t + 0.12) // no click at the end
      tone.connect(loud).connect(out.destination)
      tone.start(t)
      tone.stop(t + 0.13)
    }, () => {})
  } catch { /* a browser without sound */ }
}
