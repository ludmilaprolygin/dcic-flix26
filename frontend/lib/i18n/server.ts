import { cookies } from "next/headers";
import { type I18n, LANGUAGE_COOKIE, i18nFor } from "@/lib/i18n";
import { type ContentLanguage, DEFAULT_LANGUAGE, isContentLanguage } from "@/lib/languages";

/** Idioma elegido en el selector, según la cookie que guarda LanguageProvider. */
export async function getContentLanguage(): Promise<ContentLanguage> {
  const value = (await cookies()).get(LANGUAGE_COOKIE)?.value;
  return isContentLanguage(value) ? value : DEFAULT_LANGUAGE;
}

/** Textos de la interfaz para componentes de servidor. */
export async function getI18n(): Promise<I18n> {
  return i18nFor(await getContentLanguage());
}
