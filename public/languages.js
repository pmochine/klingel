// These names stay in their own language in every settings menu.
export const languages = {
  en: 'English',
  de: 'Deutsch',
  es: 'Español',
  fr: 'Français',
  it: 'Italiano',
  'pt-BR': 'Português (Brasil)',
  nl: 'Nederlands',
  pl: 'Polski',
  tr: 'Türkçe',
  uk: 'Українська',
  ar: 'العربية',
  ja: '日本語',
  ko: '한국어',
  'zh-CN': '简体中文',
}

/** @param {readonly string[]} preferences */
export function browserLanguage(preferences) {
  for (const tag of preferences) {
    const base = tag.toLowerCase().split('-')[0]
    const code = Object.keys(languages).find(lang => lang.split('-')[0] === base)
    if (code) return code
  }
  return 'en'
}
