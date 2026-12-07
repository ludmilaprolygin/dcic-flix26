// Formatos independientes del idioma. Los que dependen del idioma (números,
// fechas, plurales) están en lib/i18n; `pluralize` queda para /audit, que no
// se traduce.

export function formatRuntime(minutes: number): string {
  const h = Math.floor(minutes / 60);
  const m = minutes % 60;
  return h > 0 ? `${h} h ${m} min` : `${m} min`;
}

export function pluralize(n: number, singular: string, plural: string): string {
  return `${n.toLocaleString("es-AR")} ${n === 1 ? singular : plural}`;
}
