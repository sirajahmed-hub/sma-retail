/** Alt with the < or > key (comma or full stop) goes one tab back or forward. Works while typing, and Chrome does not use it. */
export const turn = (e: KeyboardEvent): -1 | 0 | 1 => {
  if (!e.altKey || e.ctrlKey || e.metaKey) return 0
  // The place on the keyboard, or the character for devices that do not say which key it was.
  if (e.code === 'Comma' || (!e.code && /^[,<]$/.test(e.key))) return -1
  return e.code === 'Period' || (!e.code && /^[.>]$/.test(e.key)) ? 1 : 0
}
