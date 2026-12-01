import i18n from 'i18next'
import { initReactI18next } from 'react-i18next'
import en from './locales/en.json'
import { resolveLanguage, readPreference, LANGUAGE_STORAGE_KEY, type LanguagePreference } from './language'

export const languages = [{ value: 'en', label: 'English' }] as const
export const localeTags = { en: 'en' } as const
export { readPreference } from './language'

let currentPreference: LanguagePreference = readPreference()

void i18n.use(initReactI18next).init({
  resources: { en: { translation: en } },
  lng: resolveLanguage(currentPreference, navigator.languages),
  fallbackLng: 'en',
  supportedLngs: languages.map(l => l.value),
  keySeparator: false,
  nsSeparator: false,
  initAsync: false,
  interpolation: { escapeValue: false }, // React escapes text and interpolated user content.
  react: { useSuspense: false },
})

export const t = (key: string, values?: Record<string, unknown>): string => i18n.t(key, values ?? {}) as string
export const getLocale = () => localeTags[i18n.language as keyof typeof localeTags] ?? 'en'
const updateDocument = () => { document.documentElement.lang = getLocale() }
updateDocument()
i18n.on('languageChanged', updateDocument)

export async function setLanguage(preference: LanguagePreference) {
  currentPreference = preference
  try { localStorage.setItem(LANGUAGE_STORAGE_KEY, preference) } catch { /* Private/restricted storage: selection still works for this session. */ }
  await i18n.changeLanguage(resolveLanguage(preference, navigator.languages))
}
window.addEventListener('languagechange', () => {
  if (currentPreference === 'system') void i18n.changeLanguage(resolveLanguage('system', navigator.languages))
})

export default i18n
