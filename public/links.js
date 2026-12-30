/** @param {string} part */
function validPart(part) {
  const decoded = decodeURIComponent(part)
  return decoded.length <= 512 && !/[\p{Cc}\p{Bidi_Control}\\?#]/u.test(decoded)
    && decoded.split('/').every(s => s && s !== '.' && s !== '..')
}

/** @param {unknown} link */
export function draftLink(link) {
  if (typeof link !== 'string') return null
  const match = /^t3code:\/\/new\/draft\?environmentId=([\w.%-]+)&projectId=([\w.%-]+)$/.exec(link)
  try {
    return match?.[1] && match[2] && validPart(match[1]) && /^[\w:-]+$/.test(decodeURIComponent(match[2])) ? link : null
  } catch {
    return null
  }
}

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
    if (!validPart(match[1]) || !validPart(match[2]) || decodeURIComponent(match[2]) !== id) return null
  } catch {
    return null
  }
  return native ? `t3code://threads/${match[1]}/${match[2]}` : link
}
