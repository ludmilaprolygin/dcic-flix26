"use client";

import { useRouter } from "next/navigation";
import { createContext, useCallback, useContext, useEffect, useMemo, useSyncExternalStore } from "react";
import { type I18n, LANGUAGE_COOKIE, i18nFor } from "@/lib/i18n";
import { type ContentLanguage, isContentLanguage } from "@/lib/languages";

// Idioma elegido en el header: el de la interfaz y el de los textos del
// catálogo (sinopsis y reseñas). Se guarda en localStorage (sincroniza entre
// pestañas, como UserProvider) y en una cookie, para que el servidor renderice
// directamente en ese idioma. `initial` es el idioma con el que renderizó el
// servidor: se usa durante la hidratación para que el HTML coincida.

const STORAGE_KEY = "dcicflix.contentLanguage";
const CHANGE_EVENT = "dcicflix:language-change";
const COOKIE_MAX_AGE = 60 * 60 * 24 * 365;

function subscribe(onChange: () => void): () => void {
  window.addEventListener("storage", onChange);
  window.addEventListener(CHANGE_EVENT, onChange);
  return () => {
    window.removeEventListener("storage", onChange);
    window.removeEventListener(CHANGE_EVENT, onChange);
  };
}

const readSnapshot = (): string | null => window.localStorage.getItem(STORAGE_KEY);
const readServerSnapshot = (): string | null => null;

/** Guarda el idioma en la cookie; `false` si el navegador no la acepta. */
function writeCookie(language: ContentLanguage): boolean {
  document.cookie = `${LANGUAGE_COOKIE}=${language}; path=/; max-age=${COOKIE_MAX_AGE}; samesite=lax`;
  return document.cookie.split("; ").includes(`${LANGUAGE_COOKIE}=${language}`);
}

interface LanguageContextValue {
  language: ContentLanguage;
  setLanguage: (language: ContentLanguage) => void;
}

const LanguageContext = createContext<LanguageContextValue | null>(null);

export function LanguageProvider({ initial, children }: { initial: ContentLanguage; children: React.ReactNode }) {
  const router = useRouter();
  const raw = useSyncExternalStore(subscribe, readSnapshot, readServerSnapshot);
  const language = isContentLanguage(raw) ? raw : initial;

  const setLanguage = useCallback((next: ContentLanguage) => {
    window.localStorage.setItem(STORAGE_KEY, next);
    window.dispatchEvent(new Event(CHANGE_EVENT));
  }, []);

  // Si el idioma difiere del que usó el servidor (cambio en el selector, en
  // otra pestaña, o una preferencia guardada antes de existir la cookie), se
  // actualiza la cookie y se vuelven a pedir los componentes de servidor.
  useEffect(() => {
    if (language !== initial && writeCookie(language)) router.refresh();
  }, [language, initial, router]);

  const value = useMemo(() => ({ language, setLanguage }), [language, setLanguage]);
  return <LanguageContext value={value}>{children}</LanguageContext>;
}

export function useContentLanguage(): LanguageContextValue {
  const ctx = useContext(LanguageContext);
  if (!ctx) throw new Error("useContentLanguage debe usarse dentro de <LanguageProvider>");
  return ctx;
}

/** Textos de la interfaz para componentes de cliente. */
export function useI18n(): I18n {
  return i18nFor(useContentLanguage().language);
}
