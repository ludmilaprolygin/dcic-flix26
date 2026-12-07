// Cliente de traducción de textos del catálogo (POST /api/translate).
//
// El LLM corre en CPU (varios segundos por texto), así que:
// 1. Lo ya traducido en esta pestaña sale de una caché en memoria.
// 2. Los textos pedidos juntos (sinopsis + reseñas de la página) se consultan
//    en un lote `cachedOnly` contra la caché del assistant (Mongo): respuesta
//    inmediata para todo lo que alguien ya tradujo.
// 3. El resto entra a una cola y se traduce de a uno, en orden. Si el
//    componente que lo pidió se desmonta (cambio de página o de idioma) antes
//    de empezar, se descarta; lo que ya empezó termina y queda cacheado.
// 4. Si la traducción no está disponible (503 / red), se deja de intentar por
//    un rato y se muestra el original.

import { ApiError, apiPost } from "@/lib/client-api";
import type { LanguageCode } from "@/lib/languages";
import type { TranslateResponse } from "@/lib/types";

export type TranslationResult = { text: string } | { error: "failed" | "unavailable" };

const LOOKUP_DELAY_MS = 30;
const LOOKUP_BATCH = 20;
const COOLDOWN_MS = 30_000;
const MAX_KEEP = 40;

interface Job {
  key: string;
  lang: LanguageCode;
  text: string;
  keep: string[];
  waiters: Set<(result: TranslationResult) => void>;
}

const done = new Map<string, TranslationResult>();
const jobs = new Map<string, Job>();
let lookupBatch: Job[] = [];
let lookupTimer: ReturnType<typeof setTimeout> | null = null;
const queue: Job[] = [];
let pumping = false;
let unavailableUntil = 0;

const keyOf = (lang: LanguageCode, text: string) => `${lang}\u0000${text}`;

/** Resultado ya conocido (sin pedir nada), para pintar al instante. */
export function peekTranslation(lang: LanguageCode, text: string): TranslationResult | undefined {
  return done.get(keyOf(lang, text));
}

export function requestTranslation(
  lang: LanguageCode,
  text: string,
  keep: string[],
  signal: AbortSignal,
): Promise<TranslationResult> {
  const key = keyOf(lang, text);
  const known = done.get(key);
  if (known) return Promise.resolve(known);
  if (Date.now() < unavailableUntil) return Promise.resolve({ error: "unavailable" });

  return new Promise((resolve) => {
    let job = jobs.get(key);
    if (!job) {
      job = { key, lang, text, keep: keep.slice(0, MAX_KEEP), waiters: new Set() };
      jobs.set(key, job);
      lookupBatch.push(job);
      lookupTimer ??= setTimeout(flushLookups, LOOKUP_DELAY_MS);
    }
    const current = job;
    current.waiters.add(resolve);
    signal.addEventListener("abort", () => current.waiters.delete(resolve), { once: true });
  });
}

function finish(job: Job, result: TranslationResult, remember: boolean) {
  jobs.delete(job.key);
  if (remember) done.set(job.key, result);
  for (const resolve of job.waiters) resolve(result);
}

async function flushLookups() {
  const batch = lookupBatch;
  lookupBatch = [];
  lookupTimer = null;

  const byLang = new Map<LanguageCode, Job[]>();
  for (const job of batch) byLang.set(job.lang, [...(byLang.get(job.lang) ?? []), job]);

  for (const [lang, all] of byLang) {
    for (let i = 0; i < all.length; i += LOOKUP_BATCH) {
      const chunk = all.slice(i, i + LOOKUP_BATCH);
      let translations: (string | null)[] = [];
      try {
        const res = await apiPost<TranslateResponse>("/api/translate", {
          target: lang,
          texts: chunk.map((j) => j.text),
          cachedOnly: true,
        });
        translations = res.translations;
      } catch {
        // Sin caché disponible: la cola decide si hay traducción o no.
      }
      chunk.forEach((job, n) => {
        const text = translations[n];
        if (typeof text === "string") finish(job, { text }, true);
        else queue.push(job);
      });
    }
  }
  void pump();
}

async function pump() {
  if (pumping) return;
  pumping = true;
  try {
    for (let job = queue.shift(); job; job = queue.shift()) {
      if (job.waiters.size === 0) {
        jobs.delete(job.key);
        continue;
      }
      if (Date.now() < unavailableUntil) {
        finish(job, { error: "unavailable" }, false);
        continue;
      }
      try {
        const res = await apiPost<TranslateResponse>("/api/translate", {
          target: job.lang,
          texts: [job.text],
          keep: job.keep,
        });
        const text = res.translations[0];
        finish(job, typeof text === "string" ? { text } : { error: "failed" }, true);
      } catch (err) {
        if (err instanceof ApiError && err.status === 400) {
          finish(job, { error: "failed" }, true);
        } else {
          unavailableUntil = Date.now() + COOLDOWN_MS;
          finish(job, { error: "unavailable" }, false);
        }
      }
    }
  } finally {
    pumping = false;
  }
}
