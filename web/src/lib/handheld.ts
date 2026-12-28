/** Handheld readers, such as the C72. Off since 23 Dec 2026, because the shop reads with attached readers only. True brings the choice back in every window. */
export const HANDHELD: boolean = false

// What the app on a C72 needs to find this server. The app reads it in Link.java.
export type Pairing = { on: boolean; urls: string[]; code: string | null }

/** The text of the QR code, or nothing while there is no address. */
export const pairing = (p: Pairing) => (p.on && p.code && p.urls.length > 0 ? ['sma-retail', p.code, ...p.urls].join('|') : '')
