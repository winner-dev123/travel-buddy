/**
 * The fixed choices behind profile and discovery fields (PROF-001/003/006, DISC-005). Values are
 * what the API accepts; labels come from the translations, or are the language's own name.
 */

/** Contract `TravelStyle`. */
export const TRAVEL_STYLES = [
  'adventure',
  'backpacking',
  'luxury',
  'food',
  'culture',
  'photography',
  'digital_nomad',
  'nature',
  'family',
] as const;
export type TravelStyle = (typeof TRAVEL_STYLES)[number];

/** Interests offered in onboarding and the discovery filters (free-form on the API). */
export const INTERESTS = [
  'food',
  'culture',
  'history',
  'nature',
  'hiking',
  'beaches',
  'nightlife',
  'art',
  'photography',
  'budget',
] as const;
export type Interest = (typeof INTERESTS)[number];

/** The API keeps at most ten spoken languages and ten content languages. */
export const MAX_LANGUAGES = 10;

/**
 * Languages people speak or read, by BCP 47 tag, each named in that language: a language list is
 * read by people who may not read the current UI language.
 */
export const LANGUAGES: readonly { tag: string; name: string }[] = [
  { tag: 'en', name: 'English' },
  { tag: 'es', name: 'Español' },
  { tag: 'pt', name: 'Português' },
  { tag: 'fr', name: 'Français' },
  { tag: 'de', name: 'Deutsch' },
  { tag: 'it', name: 'Italiano' },
  { tag: 'nl', name: 'Nederlands' },
  { tag: 'sv', name: 'Svenska' },
  { tag: 'da', name: 'Dansk' },
  { tag: 'nb', name: 'Norsk bokmål' },
  { tag: 'fi', name: 'Suomi' },
  { tag: 'pl', name: 'Polski' },
  { tag: 'cs', name: 'Čeština' },
  { tag: 'el', name: 'Ελληνικά' },
  { tag: 'tr', name: 'Türkçe' },
  { tag: 'ru', name: 'Русский' },
  { tag: 'uk', name: 'Українська' },
  { tag: 'ar', name: 'العربية' },
  { tag: 'he', name: 'עברית' },
  { tag: 'hi', name: 'हिन्दी' },
  { tag: 'zh', name: '中文' },
  { tag: 'ja', name: '日本語' },
  { tag: 'ko', name: '한국어' },
  { tag: 'id', name: 'Bahasa Indonesia' },
  { tag: 'th', name: 'ไทย' },
  { tag: 'vi', name: 'Tiếng Việt' },
];

/** The language's own name, or its tag when it isn't one of ours (set elsewhere). */
export function languageName(tag: string): string {
  return LANGUAGES.find((language) => language.tag === tag)?.name ?? tag;
}

/** Currencies offered for prices and budgets (ISO 4217). */
export const CURRENCIES = [
  'USD',
  'EUR',
  'GBP',
  'BRL',
  'CAD',
  'AUD',
  'NZD',
  'MXN',
  'ARS',
  'CLP',
  'COP',
  'PEN',
  'CHF',
  'SEK',
  'NOK',
  'DKK',
  'PLN',
  'CZK',
  'TRY',
  'ZAR',
  'JPY',
  'CNY',
  'KRW',
  'INR',
  'SGD',
  'HKD',
  'THB',
  'IDR',
] as const;

/**
 * A country's or currency's name in the UI language when the runtime knows it
 * (`Intl.DisplayNames`), else null so the caller shows the code.
 */
export function displayName(
  type: 'region' | 'currency',
  code: string,
  locale: string,
): string | null {
  try {
    const names = new Intl.DisplayNames([locale], { type, fallback: 'none' });
    return names.of(code) ?? null;
  } catch {
    return null;
  }
}

/** Adds or removes `value`, keeping at most `max` choices. */
export function toggle<T>(list: readonly T[], value: T, max = Infinity): T[] {
  if (list.includes(value)) return list.filter((item) => item !== value);
  return list.length >= max ? [...list] : [...list, value];
}

/** Same members, whatever the order. */
export function sameSet(a: readonly string[], b: readonly string[]): boolean {
  return a.length === b.length && a.every((item) => b.includes(item));
}
