/**
 * Accepts only canonical T3 links. The desktop and iOS link is built after the check.
 * @param {unknown} link
 * @param {string} id
 * @param {boolean} [native]
 */
export function threadLink(link, id, native = false) {
  if (typeof link !== 'string') return null
  const match = /^https:\/\/app\.t3\.codes\/threads\/([\w.%-]+)\/([\w.%-]+)$/.exec(link)
  if (!match?.[1] || !match[2]) return null
  try {
    for (const part of [match[1], match[2]]) {
      const decoded = decodeURIComponent(part)
      if (/[\p{Cc}\\?#]/u.test(decoded) || decoded.split('/').some(s => !s || s === '.' || s === '..')) return null
    }
    if (decodeURIComponent(match[2]) !== id) return null
  } catch {
    return null
  }
  return native ? `t3code://threads/${match[1]}/${match[2]}` : link
}
