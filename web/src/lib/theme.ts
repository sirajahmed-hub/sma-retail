/** Light or dark, remembered on this computer. theme.js sets it before the page is drawn. */
export type Theme = 'light' | 'dark'
export const theme = () => document.documentElement.dataset.theme as Theme
export function setTheme(t: Theme) {
  document.documentElement.dataset.theme = t
  try { localStorage.setItem('sma-theme', t) } catch { /* storage is off, so it lasts until the page is closed */ }
}
