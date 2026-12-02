const compact = new Intl.NumberFormat("es-AR", { notation: "compact", maximumFractionDigits: 1 });
const oneDecimal = new Intl.NumberFormat("es-AR", { minimumFractionDigits: 1, maximumFractionDigits: 1 });
const longDate = new Intl.DateTimeFormat("es-AR", { day: "numeric", month: "short", year: "numeric" });

export function formatCompact(n: number): string {
  return compact.format(n);
}

export function formatRating(n: number): string {
  return oneDecimal.format(n);
}

export function formatRuntime(minutes: number): string {
  const h = Math.floor(minutes / 60);
  const m = minutes % 60;
  return h > 0 ? `${h} h ${m} min` : `${m} min`;
}

export function formatDate(iso: string): string {
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? "" : longDate.format(d);
}

export function pluralize(n: number, singular: string, plural: string): string {
  return `${n.toLocaleString("es-AR")} ${n === 1 ? singular : plural}`;
}
