import en from '@/locales/en.json';

// Hindi (about 30 KB gzipped) loads only for people who use it:
// LanguageProvider awaits loadLanguage('hi') before switching, and until then
// 'hi' reads English.
const translations = { en };

export function loadLanguage(language) {
  if (language !== 'hi' || translations.hi) return Promise.resolve();
  return import('@/locales/hi.json').then((module) => {
    translations.hi = module.default;
  });
}

export function getTranslation(key, language = 'en') {
  const keys = key.split('.');
  let value = translations[language] || translations.en;

  for (const k of keys) {
    if (!value || typeof value !== 'object' || !(k in value)) {
      console.warn(`Translation missing for key: ${key} in language: ${language}`);
      return key;
    }
    value = value[k];
  }

  return value;
}

// Screens written in English inside their code (Tally, Settings, attendance
// rules) say it through tr(): tr('Save rules') or tr`${n} of ${total} selected`.
// The Hindi sits under "phrases" in locales/hi.json, keyed by the English with
// {0}, {1}… for the blanks; without one, the English shows. No key to invent,
// and English users load nothing for it.
let phraseLanguage = 'en';

/** LanguageProvider says which language is on, before anything under it draws. */
export function setPhraseLanguage(language) {
  phraseLanguage = language;
}

/** The language on screen, for month names written by the browser. Digits stay 0-9, as everywhere in the app. */
export const phraseLocale = () => (phraseLanguage === 'hi' ? 'hi-IN' : 'en-US');

export function tr(text, ...values) {
  const parts = Array.isArray(text) ? text : [text];
  const english = parts.reduce((all, part, i) => `${all}{${i - 1}}${part}`);
  const phrase = (phraseLanguage === 'hi' && translations.hi?.phrases[english.trim()]) || null;
  // The spaces round a phrase belong to the sentence it sits in.
  const written = phrase ? english.replace(english.trim(), () => phrase) : english;
  return values.length ? written.replace(/\{(\d+)\}/g, (_, i) => (values[i] === false ? '' : values[i] ?? '')) : written;
}
