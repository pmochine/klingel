// A blocking script in the head. Apply the saved colors before the body can paint.
(() => {
  const root = document.documentElement
  const dark = matchMedia('(prefers-color-scheme: dark)')
  const color = /** @type {HTMLMetaElement} */ (document.querySelector('meta[name=theme-color]'))

  /** @param {string} key @param {string[]} choices @param {string} fallback */
  function read(key, choices, fallback) {
    try {
      const value = localStorage.getItem(key)
      if (value && choices.includes(value)) return value
    } catch { /* Storage is optional. */ }
    return fallback
  }

  let mode = read('mode', ['light', 'dark'], 'system')
  root.dataset.palette = read('palette', ['door', 'plum', 'sand', 'forest'], 'original')
  function apply() {
    root.dataset.scheme = mode === 'system' ? (dark.matches ? 'dark' : 'light') : mode
    color.content = getComputedStyle(root).getPropertyValue('--paper').trim()
  }
  apply()
  dark.addEventListener('change', apply)

  document.addEventListener('DOMContentLoaded', () => {
    const modes = /** @type {HTMLSelectElement} */ (document.getElementById('mode'))
    const palettes = /** @type {HTMLSelectElement} */ (document.getElementById('palette'))
    modes.value = mode
    palettes.value = root.dataset.palette ?? 'original'
    for (const select of [modes, palettes]) {
      select.addEventListener('change', () => {
        mode = modes.value
        root.dataset.palette = palettes.value
        try { localStorage.setItem(select.id, select.value) } catch { /* Only in this tab. */ }
        apply()
      })
    }
  })
})()
