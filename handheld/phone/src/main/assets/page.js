// Runs in every page of the app. A page inside an app can neither print nor save a file by itself, so both are handed to Android.
(function () {
  if (!window.SmaApp || window.smaReady) return
  window.smaReady = true
  window.print = function () { SmaApp.print() }

  var save = function (name, blob) {
    var r = new FileReader()
    r.onload = function () { SmaApp.save(name, String(r.result).split(',')[1] || '') }
    r.readAsDataURL(blob)
  }
  // A list the page made itself.
  var made = new Map(), make = URL.createObjectURL, drop = URL.revokeObjectURL, click = HTMLAnchorElement.prototype.click
  URL.createObjectURL = function (b) { var u = make.call(URL, b); if (b instanceof Blob) made.set(u, b); return u }
  URL.revokeObjectURL = function (u) { made.delete(u); drop.call(URL, u) }
  HTMLAnchorElement.prototype.click = function () { if (this.download && made.has(this.href)) save(this.download, made.get(this.href)); else click.call(this) }
  // A list the server makes.
  document.addEventListener('click', function (e) {
    var a = e.target.closest && e.target.closest('a[href]')
    if (!a || a.origin !== location.origin || !a.pathname.startsWith('/api/')) return
    e.preventDefault()
    fetch(a.href).then(function (r) {
      if (!r.ok) throw new Error(r.status)
      var said = /filename="?([^";]+)/.exec(r.headers.get('Content-Disposition') || '')
      return r.blob().then(function (b) { save(said ? said[1] : a.download || 'list.csv', b) })
    }).catch(function () { SmaApp.failed() })
  }, true)
})()
