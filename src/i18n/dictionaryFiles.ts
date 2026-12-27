/** Reads the dictionaries of one text domain: the locale in use and the English fallback. */

export const DEFAULT_LOCALE = "en";

export interface DictionaryPair<TDictionary> {
  readonly active: TDictionary;
  readonly fallback: TDictionary;
}

/**
 * Loads `locales/<prefix><locale>.json` and its English counterpart. A locale that fails to load
 * falls back to English, a missing English file is an error.
 */
export async function loadDictionaryPair<TDictionary>(
  prefix: string,
  locale: string,
): Promise<DictionaryPair<TDictionary>> {
  const [fallback, active] = await Promise.all([
    loadDictionary<TDictionary>(`${prefix}${DEFAULT_LOCALE}`),
    locale === DEFAULT_LOCALE
      ? undefined
      : loadDictionary<TDictionary>(`${prefix}${locale}`).catch((error: unknown) => {
          console.warn(error);
          return undefined;
        }),
  ]);
  return { active: active ?? fallback, fallback };
}

async function loadDictionary<TDictionary>(name: string): Promise<TDictionary> {
  const response = await fetch(new URL(`locales/${name}.json`, import.meta.url));
  if (!response.ok) {
    throw new Error(`Failed to load the dictionary "${name}": ${response.status}`);
  }
  return (await response.json()) as TDictionary;
}
