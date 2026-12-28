import { useEffect } from 'react'

// A barcode scanner on a USB cable is a keyboard to the computer: it types the number, much faster than any person, and most press Enter after it.
// This tells the two apart, so a scan works on every page, with or without that Enter, and never lands in a money box or presses a button.

/** The most time between two characters of a scan, and the most on average. A person needs 80 to 200 ms for each. A slow scanner takes 20. */
const GAP = 80, USUAL = 45
/** How long nothing may come before a scan without Enter counts as whole. Long enough for a computer that is busy for a moment, so half a code is never taken. */
const PAUSE = 200
/** Shorter codes than this are left to the box they are typed in. */
const LEAST = 6

export class Typing {
  private text = ''; private first = 0; private last = 0
  /** Takes the next character. True when it is the first of something new. */
  add(char: string, at: number): boolean {
    const fresh = !this.text || at - this.last > GAP
    if (fresh) { this.text = ''; this.first = at }
    this.text += char; this.last = at
    return fresh
  }
  /** The code, when what was typed up to now can only come from a scanner. It is then forgotten. Without a time it is a pause that ends it: a busy page notices that late. */
  end(at = this.last): string | null {
    const { text, first, last } = this
    this.text = ''
    return text.length >= LEAST && at - last <= GAP * 2 && (last - first) / (text.length - 1) <= USUAL ? text : null
  }
  clear() { this.text = '' }
}

let just: { code: string; at: number } | null = null
/** The code, when what is being sent off this moment was scanned and not typed. */
export const scanned = () => (just && performance.now() - just.at < 400 ? just.code : null)

const setBox = (box: HTMLInputElement, to: string) => {
  // React only notices a new value that is set in the browser's own way.
  Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(box, to)
  box.dispatchEvent(new Event('input', { bubbles: true }))
}

/**
 * Listens for the scanner while the page is open.
 * A box with data-scan takes the code itself: its form is sent, also when the scanner presses no Enter. With "pick" the box chooses the item, and the form around it waits.
 * With "item" the box stays as it was, and the item is shown.
 * Without a box, `onItem` gets the code. A box for an amount never keeps one.
 */
export function useScanner(onItem?: (code: string) => void) {
  useEffect(() => {
    const typing = new Typing()
    let before = '', timer: ReturnType<typeof setTimeout> | undefined
    const finish = (code: string, e: KeyboardEvent | null) => {
      just = { code, at: performance.now() }
      const at = document.activeElement, box = at instanceof HTMLInputElement ? at : null, stop = () => { e?.preventDefault(); e?.stopPropagation() }
      if (box?.dataset.scan === 'item') { stop(); setBox(box, before); onItem?.(code) }
      else if (box?.dataset.scan !== undefined) {
        // Not left to the Enter itself: a form whose button is off for now, such as when nothing matches yet, would not be sent.
        if (box.form && box.dataset.scan !== 'pick') { stop(); box.form.requestSubmit() } else if (!e) box.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }))
      }
      else if (box?.inputMode === 'decimal') { stop(); setBox(box, before) }
      else if (!at?.matches('input, textarea, select, [contenteditable]')) { stop(); if (!document.querySelector('dialog[open]')) onItem?.(code) }
    }
    const paused = () => {
      // Characters that wait for the busy page still belong to this scan.
      if ((navigator as { scheduling?: { isInputPending?: () => boolean } }).scheduling?.isInputPending?.()) { timer = setTimeout(paused, 40); return }
      const code = typing.end()
      if (code) finish(code, null)
    }
    const press = (e: KeyboardEvent) => {
      if (!e.isTrusted || e.ctrlKey || e.metaKey || e.altKey || e.repeat) { if (e.isTrusted) typing.clear(); return }
      if (e.key.length === 1) {
        clearTimeout(timer)
        if (typing.add(e.key, e.timeStamp)) before = (document.activeElement as HTMLInputElement | null)?.value ?? ''
        timer = setTimeout(paused, PAUSE)
      } else if (e.key === 'Enter' || e.key === 'Tab') {
        clearTimeout(timer)
        const code = typing.end(e.timeStamp)
        if (code) finish(code, e)
        else if (scanned()) { e.preventDefault(); e.stopPropagation() } // the Enter of a scan that was taken a moment ago
      } else if (e.key !== 'Shift') typing.clear()
    }
    window.addEventListener('keydown', press, true)
    return () => { clearTimeout(timer); window.removeEventListener('keydown', press, true) }
  }, [onItem])
}
