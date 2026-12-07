// Suite de idiomas de la traducción de contenidos. Debe coincidir con
// LANGUAGES de assistant/src/assistant/translate.py.

export const LANGUAGES = [
  { code: "es", label: "Español" },
  { code: "en", label: "English" },
  { code: "pt", label: "Português" },
  { code: "fr", label: "Français" },
  { code: "it", label: "Italiano" },
  { code: "de", label: "Deutsch" },
] as const;

export type LanguageCode = (typeof LANGUAGES)[number]["code"];

/** "original" = sin traducir (los textos del catálogo están en inglés). */
export type ContentLanguage = LanguageCode | "original";

export const DEFAULT_LANGUAGE: ContentLanguage = "es";

export function isContentLanguage(value: unknown): value is ContentLanguage {
  return value === "original" || LANGUAGES.some((l) => l.code === value);
}
