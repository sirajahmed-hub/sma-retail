// Runs before the page is drawn, so there is no flash of the wrong theme.
(function () {
  var t = null
  try { t = localStorage.getItem('sma-theme') } catch (e) { /* storage is off */ }
  if (t !== 'light' && t !== 'dark') t = matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light'
  document.documentElement.dataset.theme = t
})()
