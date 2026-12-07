"use client";

import { useEffect, useState } from "react";
import { Languages } from "lucide-react";
import { useAssistantStatus } from "@/components/AssistantStatusProvider";
import { useContentLanguage, useI18n } from "@/components/LanguageProvider";
import type { LanguageCode } from "@/lib/languages";
import { peekTranslation, requestTranslation, type TranslationResult } from "@/lib/translation";

interface Props {
  text: string;
  /** Nombres y títulos que la traducción debe dejar como están. */
  keep?: string[];
  className?: string;
  /** Sin aviso si la traducción falla (p. ej. en cada reseña de un listado). */
  quiet?: boolean;
}

/**
 * Texto del catálogo en el idioma elegido en el header. Mientras se traduce
 * (o si no se puede) muestra el original, así la página nunca se rompe. Sin
 * el servicio de traducción se muestra el original, sin avisos (el selector
 * sigue cambiando el idioma de la interfaz).
 */
export function TranslatedText({ text, keep = [], className, quiet = false }: Props) {
  const { language } = useContentLanguage();
  const { t } = useI18n();
  const { llmAvailable, recheck } = useAssistantStatus();
  const lang: LanguageCode | null =
    llmAvailable && language !== "original" ? language : null;
  const { result, pending } = useTranslation(lang, text, keep);
  const [showOriginal, setShowOriginal] = useState(false);
  const unavailable = result !== undefined && "error" in result && result.error === "unavailable";

  // Si la traducción falló por falta de servicio, reconsultar el estado: si
  // el LLM se cayó, este texto vuelve al original.
  useEffect(() => {
    if (unavailable) recheck();
  }, [unavailable, recheck]);

  const translated = result && "text" in result && result.text !== text ? result.text : null;
  const showing = translated && !showOriginal ? translated : text;

  return (
    <div className="translated">
      <p className={className} lang={translated && !showOriginal && lang ? lang : undefined}>
        {showing}
      </p>
      {pending && (
        <span className="translated__note translated__note--pending" role="status">
          <Languages aria-hidden="true" /> {t("translated.pending")}
        </span>
      )}
      {translated && (
        <span className="translated__note">
          <Languages aria-hidden="true" />
          {showOriginal ? t("translated.original") : t("translated.ai")}
          <span aria-hidden="true">·</span>
          <button type="button" className="translated__toggle" onClick={() => setShowOriginal((v) => !v)}>
            {showOriginal ? t("translated.showTranslation") : t("translated.showOriginal")}
          </button>
        </span>
      )}
      {!quiet && result && "error" in result && (
        <span className="translated__note">
          <Languages aria-hidden="true" />
          {result.error === "unavailable"
            ? t("translated.unavailable")
            : t("translated.failed")}
        </span>
      )}
    </div>
  );
}

function useTranslation(lang: LanguageCode | null, text: string, keep: string[]) {
  const [state, setState] = useState<{ key: string; result: TranslationResult } | null>(null);
  const keepKey = keep.join("\n");
  const key = lang && text.trim() ? `${lang}\n${text}` : null;

  useEffect(() => {
    if (!lang || !text.trim()) return;
    const controller = new AbortController();
    const names = keepKey ? keepKey.split("\n") : [];
    requestTranslation(lang, text, names, controller.signal).then((result) => {
      if (!controller.signal.aborted) setState({ key: `${lang}\n${text}`, result });
    });
    return () => controller.abort();
  }, [lang, text, keepKey]);

  if (!key || !lang) return { result: undefined, pending: false };
  const result = peekTranslation(lang, text) ?? (state?.key === key ? state.result : undefined);
  return { result, pending: result === undefined };
}
