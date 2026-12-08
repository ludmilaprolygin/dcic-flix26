import type { AuditSource } from "@/lib/types";

/** /audit es una vista interna (sólo en español): sin chat ni selector de idioma. */
export function isAuditPath(pathname: string | null): boolean {
  return pathname === "/audit" || !!pathname?.startsWith("/audit/");
}

// Catálogo de reglas del agente de saneamiento (`ruleId` en audit_runs.metrics
// y audit_details). El orden es el del pipeline (design.md, D6). Reglas que el
// backend informe y no estén acá se muestran igual, con su id crudo.

export interface AuditRule {
  id: string;
  label: string;
  description: string;
  entity: "movie" | "review";
}

export const AUDIT_RULES: AuditRule[] = [
  { id: "movies.dedupe", label: "Películas deduplicadas", description: "Registros redundantes fusionados en uno canónico", entity: "movie" },
  { id: "movies.year", label: "Años normalizados", description: "Años en texto o con ruido convertidos a entero", entity: "movie" },
  { id: "movies.runtime", label: "Duraciones normalizadas", description: "Minutos convertidos a entero válido", entity: "movie" },
  { id: "movies.genres", label: "Géneros corregidos", description: "Listas de géneros homogeneizadas", entity: "movie" },
  { id: "movies.imdb", label: "Ratings de IMDb ajustados", description: "Ratings fuera de rango o mal tipados", entity: "movie" },
  { id: "movies.title", label: "Títulos limpiados", description: "Espacios y caracteres espurios removidos", entity: "movie" },
  { id: "reviews.spam", label: "Comentarios basura descartados", description: "Spam y texto sin contenido purgados", entity: "review" },
  { id: "reviews.date", label: "Fechas normalizadas", description: "Fechas convertidas a ISO o marcadas inválidas", entity: "review" },
  { id: "reviews.orphan", label: "Reseñas huérfanas eliminadas", description: "Reseñas de películas inexistentes", entity: "review" },
  { id: "reviews.duplicate_vote", label: "Votos duplicados resueltos", description: "Un único voto por usuario y película", entity: "review" },
  { id: "reviews.rating", label: "Ratings de reseñas normalizados", description: "Ratings mal tipados o fuera de rango convertidos a entero 1..5", entity: "review" },
  { id: "reviews.rating_imputed", label: "Notas imputadas por el LLM", description: "Ratings nulos inferidos a partir del comentario", entity: "review" },
];

const RULES_BY_ID = new Map(AUDIT_RULES.map((r) => [r.id, r]));

export function ruleLabel(id: string): string {
  return RULES_BY_ID.get(id)?.label ?? id;
}

/** Reglas conocidas + las que aparezcan en las métricas, en orden de pipeline. */
export function rulesWithCounts(metrics: Record<string, number>): { rule: AuditRule | null; id: string; count: number }[] {
  const known = AUDIT_RULES.map((rule) => ({ rule, id: rule.id, count: metrics[rule.id] ?? 0 }));
  const extra = Object.entries(metrics)
    .filter(([id]) => !RULES_BY_ID.has(id))
    .map(([id, count]) => ({ rule: null, id, count }));
  return [...known, ...extra];
}

export const SOURCE_LABELS: Record<AuditSource, string> = {
  rule: "Regla",
  llm: "LLM",
  fallback: "Fallback",
};

export function parseSource(value: string | null): AuditSource | null {
  return value === "rule" || value === "llm" || value === "fallback" ? value : null;
}

const ENTITY_LABELS: Record<string, string> = { movie: "Película", review: "Reseña" };

export function entityLabel(entity: string): string {
  return ENTITY_LABELS[entity] ?? entity;
}

/** Representación legible de un valor antes/después (puede ser cualquier JSON). */
export function formatAuditValue(value: unknown): { text: string; empty: boolean; block: boolean } {
  if (value === null || value === undefined) return { text: "null", empty: true, block: false };
  if (typeof value === "string") return { text: JSON.stringify(value), empty: false, block: value.length > 80 };
  if (typeof value === "number" || typeof value === "boolean") return { text: String(value), empty: false, block: false };
  const text = JSON.stringify(value, null, 2);
  return { text, empty: false, block: text.includes("\n") || text.length > 80 };
}
