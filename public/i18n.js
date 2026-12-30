import { browserLanguage, languages } from './languages.js'
import english from './locales/en.json' with { type: 'json' }

/** @typedef {keyof typeof english} Key */
let words = english
let formats = formatters('en')

/** @param {string} language */
function formatters(language) {
  const locale = language === 'en' ? 'en-GB' : language
  return {
    language,
    number: new Intl.NumberFormat(locale, { useGrouping: false }),
    plurals: new Intl.PluralRules(locale),
    date: new Intl.DateTimeFormat(locale, { dateStyle: 'medium', timeStyle: 'short' }),
    relative: new Intl.RelativeTimeFormat(locale, { numeric: 'auto', style: 'short' }),
    units: /** @type {Map<string, Intl.NumberFormat>} */ (new Map()),
  }
}

/** @param {Key} key @param {Record<string, string>} [values] */
export function t(key, values = {}) {
  return words[key].replace(/\{(\w+)\}/g, (_, name) => values[name] ?? '')
}

/** @param {number} count */
export const digits = count => formats.number.format(count)

/** @param {'projects' | 'chats' | 'need'} key @param {number} count */
export function counted(key, count) {
  const form = formats.plurals.select(count)
  const suffix = form === 'one' ? 'One' : form === 'few' && key !== 'need' ? 'Few' : 'Other'
  return t(/** @type {Key} */ (key + suffix), { count: digits(count) })
}

/**
 * @param {string} iso
 * @param {boolean} [compact]
 * @returns {[number, 'second' | 'minute' | 'hour' | 'day' | 'week' | 'month' | 'year']}
 */
function elapsed(iso, compact) {
  const minutes = Math.floor((Date.now() - Date.parse(iso)) / 60_000)
  if (minutes < 1) return [0, 'second']
  if (minutes < 60) return [minutes, 'minute']
  if (minutes < 1440) return [Math.floor(minutes / 60), 'hour']
  const days = Math.floor(minutes / 1440)
  if (compact || days < 14) return [days, 'day']
  if (days < 60) return [Math.floor(days / 7), 'week']
  if (days < 365) return [Math.floor(days / 30), 'month']
  return [Math.floor(days / 365), 'year']
}

/** @param {string} iso */
export function lastSeen(iso) {
  const [amount, unit] = elapsed(iso)
  return amount ? formats.relative.format(-amount, unit) : t('justNow')
}

/** @param {string} iso @param {boolean} compact */
function age(iso, compact) {
  const { language, units } = formats
  const [amount, unit] = elapsed(iso, compact)
  if (unit === 'second') return formats.relative.format(0, unit)
  // Keep the original English abbreviations, including the space before the unit.
  if (language === 'en' && !compact && unit !== 'day') {
    return digits(amount) + ' ' + { minute: 'min', hour: 'h', week: 'wk', month: 'mo', year: 'y' }[unit]
  }
  const unitDisplay = compact ? 'narrow' : 'short'
  const key = unit + unitDisplay
  let format = units.get(key)
  if (!format) {
    format = new Intl.NumberFormat(language, { style: 'unit', unit, unitDisplay })
    units.set(key, format)
  }
  return format.format(amount)
}

/** @param {string | null} iso @param {boolean} [compact] */
export function timestamp(iso, compact = false) {
  const time = document.createElement('time')
  if (iso) {
    time.textContent = age(iso, compact)
    time.dateTime = iso
    time.title = formats.date.format(new Date(iso))
    time.setAttribute('aria-label', lastSeen(iso))
  } else time.setAttribute('aria-label', t('noTime'))
  return time
}

/** @param {string} text */
export function isolate(text) {
  const node = document.createElement('bdi')
  node.textContent = text.trim() ? text : t('untitled')
  return node
}

/** @param {string} code @param {typeof english} translations */
function apply(code, translations) {
  words = translations
  if (code !== formats.language) formats = formatters(code)
  document.documentElement.lang = code
  document.documentElement.dir = code === 'ar' ? 'rtl' : 'ltr'
  for (const node of document.querySelectorAll('[data-i18n]')) {
    node.textContent = t(/** @type {Key} */ (node.getAttribute('data-i18n')))
  }
  for (const node of document.querySelectorAll('[data-label]')) {
    const text = t(/** @type {Key} */ (node.getAttribute('data-label')))
    node.setAttribute('aria-label', text)
    if (node instanceof HTMLInputElement) node.placeholder = text
    if (node instanceof HTMLButtonElement) node.title = text
  }
}

/** @param {() => void} redraw */
export async function setupLanguage(redraw) {
  const menu = /** @type {HTMLSelectElement} */ (document.getElementById('language'))
  for (const [code, name] of Object.entries(languages)) {
    const option = new Option(name, code)
    option.lang = code
    option.dir = 'auto'
    menu.add(option)
  }
  try {
    const saved = localStorage.getItem('language')
    if (saved && Object.hasOwn(languages, saved)) menu.value = saved
  } catch { /* Use the browser preference. */ }

  let sequence = 0
  async function load() {
    const request = ++sequence
    let code = menu.value || browserLanguage(navigator.languages)
    let translations = english
    if (code !== 'en') {
      try {
        const response = await fetch('/locales/' + code + '.json', { signal: AbortSignal.timeout(5_000) })
        if (!response.ok) throw new Error('Language unavailable')
        translations = await response.json()
      } catch {
        code = 'en'
      }
    }
    if (request !== sequence) return
    apply(code, translations)
    if (!document.body.hidden) redraw()
    document.body.hidden = false
  }
  menu.addEventListener('change', () => {
    try {
      if (menu.value) localStorage.setItem('language', menu.value)
      else localStorage.removeItem('language')
    } catch { /* Only in this tab. */ }
    void load()
  })
  window.addEventListener('languagechange', () => { if (!menu.value) void load() })
  await load()
}
