// Textos de la interfaz según el idioma del selector del header. Lo usan
// tanto el servidor (`getI18n` en ./server) como el cliente (`useI18n` en
// LanguageProvider), con el mismo idioma: el elegido se guarda también en una
// cookie para que el HTML del servidor ya salga traducido.

import { type ContentLanguage, DEFAULT_LANGUAGE, type LanguageCode } from "@/lib/languages";
import { MESSAGES, type MessageKey } from "@/lib/i18n/messages";

export type { MessageKey } from "@/lib/i18n/messages";

export const LANGUAGE_COOKIE = "dcicflix.lang";

const LOCALES: Record<LanguageCode, string> = {
  es: "es-AR",
  en: "en-US",
  pt: "pt-BR",
  fr: "fr-FR",
  it: "it-IT",
  de: "de-DE",
};

/** "Original" sólo afecta a los textos del catálogo: la interfaz queda en castellano. */
export function uiLanguage(language: ContentLanguage): LanguageCode {
  return language === "original" ? "es" : language;
}

type PluralBase = { [K in MessageKey]: K extends `${infer B}.one` ? B : never }[MessageKey];
type Vars = Record<string, string | number>;

export interface I18n {
  lang: LanguageCode;
  locale: string;
  /** Texto con `{variables}` reemplazadas (los números se formatean). */
  t: (key: MessageKey, vars?: Vars) => string;
  /** Plural según el idioma: `{n}` es `count` formateado. */
  tn: (base: PluralBase, count: number, vars?: Vars) => string;
  num: (n: number) => string;
  compact: (n: number) => string;
  rating: (n: number) => string;
  /** Fecha ISO en formato corto; "" si no es válida. */
  date: (iso: string) => string;
  /** Género del dataset (en inglés) en el idioma de la interfaz. */
  genre: (name: string) => string;
}

function create(lang: LanguageCode): I18n {
  const messages = MESSAGES[lang];
  const locale = LOCALES[lang];
  const number = new Intl.NumberFormat(locale);
  const compact = new Intl.NumberFormat(locale, { notation: "compact", maximumFractionDigits: 1 });
  const oneDecimal = new Intl.NumberFormat(locale, { minimumFractionDigits: 1, maximumFractionDigits: 1 });
  const longDate = new Intl.DateTimeFormat(locale, { day: "numeric", month: "short", year: "numeric" });
  const plurals = new Intl.PluralRules(locale);

  const fill = (text: string, vars?: Vars) =>
    vars
      ? text.replace(/\{(\w+)\}/g, (match, name: string) => {
          const value = vars[name];
          if (value === undefined) return match;
          return typeof value === "number" ? number.format(value) : value;
        })
      : text;

  return {
    lang,
    locale,
    t: (key, vars) => fill(messages[key], vars),
    tn: (base, count, vars) => {
      const form = plurals.select(count) === "one" ? "one" : "other";
      return fill(messages[`${base}.${form}` as MessageKey], { n: count, ...vars });
    },
    num: (n) => number.format(n),
    compact: (n) => compact.format(n),
    rating: (n) => oneDecimal.format(n),
    date: (iso) => {
      const d = new Date(iso);
      return Number.isNaN(d.getTime()) ? "" : longDate.format(d);
    },
    genre: (name) => {
      const key = `genre.${name.trim()}`;
      return key in messages ? messages[key as MessageKey] : name;
    },
  };
}

const cache = new Map<LanguageCode, I18n>();

export function i18nFor(language: ContentLanguage = DEFAULT_LANGUAGE): I18n {
  const lang = uiLanguage(language);
  let i18n = cache.get(lang);
  if (!i18n) {
    i18n = create(lang);
    cache.set(lang, i18n);
  }
  return i18n;
}
