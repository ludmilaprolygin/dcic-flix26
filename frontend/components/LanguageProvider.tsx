"use client";

import { createContext, useCallback, useContext, useMemo, useSyncExternalStore } from "react";
import { type ContentLanguage, DEFAULT_LANGUAGE, isContentLanguage } from "@/lib/languages";

// Idioma en que se muestran los textos del catálogo (sinopsis y reseñas),
// guardado en localStorage. Igual que UserProvider: useSyncExternalStore
// evita desajustes de hidratación y sincroniza entre pestañas.

const STORAGE_KEY = "dcicflix.contentLanguage";
const CHANGE_EVENT = "dcicflix:language-change";

function subscribe(onChange: () => void): () => void {
  window.addEventListener("storage", onChange);
  window.addEventListener(CHANGE_EVENT, onChange);
  return () => {
    window.removeEventListener("storage", onChange);
    window.removeEventListener(CHANGE_EVENT, onChange);
  };
}

const readSnapshot = (): string | null => window.localStorage.getItem(STORAGE_KEY);
const readServerSnapshot = (): string | undefined => undefined;

interface LanguageContextValue {
  /** `undefined` mientras hidrata (se muestra el original). */
  language: ContentLanguage | undefined;
  setLanguage: (language: ContentLanguage) => void;
}

const LanguageContext = createContext<LanguageContextValue | null>(null);

export function LanguageProvider({ children }: { children: React.ReactNode }) {
  const raw = useSyncExternalStore(subscribe, readSnapshot, readServerSnapshot);
  const language = raw === undefined ? undefined : isContentLanguage(raw) ? raw : DEFAULT_LANGUAGE;

  const setLanguage = useCallback((next: ContentLanguage) => {
    window.localStorage.setItem(STORAGE_KEY, next);
    window.dispatchEvent(new Event(CHANGE_EVENT));
  }, []);

  const value = useMemo(() => ({ language, setLanguage }), [language, setLanguage]);
  return <LanguageContext value={value}>{children}</LanguageContext>;
}

export function useContentLanguage(): LanguageContextValue {
  const ctx = useContext(LanguageContext);
  if (!ctx) throw new Error("useContentLanguage debe usarse dentro de <LanguageProvider>");
  return ctx;
}
