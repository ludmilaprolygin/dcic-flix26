// Orden del catálogo: GET /api/movies?sort=<SortKey>. En la URL del frontend
// el orden por defecto se omite (`/?sort=title`, pero `/` para "popular").

export const SORT_OPTIONS = {
  popular: "Más populares",
  rating: "Mejor nota en IMDb",
  community: "Mejor nota de la comunidad",
  title: "Título (A–Z)",
  year_desc: "Más recientes",
  year_asc: "Más antiguas",
} as const;

export type SortKey = keyof typeof SORT_OPTIONS;

export const DEFAULT_SORT: SortKey = "popular";

export function parseSort(value: string | null): SortKey {
  return value !== null && Object.hasOwn(SORT_OPTIONS, value) ? (value as SortKey) : DEFAULT_SORT;
}

/** Valor para la URL del frontend: `null` si es el orden por defecto. */
export function sortParam(sort: SortKey): SortKey | null {
  return sort === DEFAULT_SORT ? null : sort;
}
