import es from './es.js';
import ca from './ca.js';
import eu from './eu.js';
import en from './en.js';

const DICTS = { es, ca, eu, en };

let currentLang = 'es';

export function detectDefaultLang() {
  const nav = (navigator.language || 'es').toLowerCase();
  if (nav.startsWith('ca')) return 'ca';
  if (nav.startsWith('eu')) return 'eu';
  if (nav.startsWith('en')) return 'en';
  return 'es';
}

export function setLanguage(lang) {
  currentLang = DICTS[lang] ? lang : 'es';
  document.documentElement.lang = currentLang;
  applyTranslations();
  return currentLang;
}

export function getLanguage() {
  return currentLang;
}

export function t(key, vars = null) {
  const dict = DICTS[currentLang] || DICTS.es;
  let str = dict[key] ?? DICTS.es[key] ?? key;
  if (vars) {
    for (const [k, v] of Object.entries(vars)) {
      str = str.replaceAll(`{${k}}`, String(v));
    }
  }
  return str;
}

export function applyTranslations(root = document) {
  root.querySelectorAll('[data-i18n]').forEach((el) => {
    const key = el.getAttribute('data-i18n');
    if (key) el.textContent = t(key);
  });
  root.querySelectorAll('[data-i18n-placeholder]').forEach((el) => {
    const key = el.getAttribute('data-i18n-placeholder');
    if (key) el.setAttribute('placeholder', t(key));
  });
}
