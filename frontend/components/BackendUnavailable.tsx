import Link from "next/link";

export function BackendUnavailable({ retryHref }: { retryHref: string }) {
  return (
    <section className="state">
      <h1>No pudimos conectar con el catálogo</h1>
      <p>El servicio todavía está arrancando o no responde. Probá de nuevo en unos segundos.</p>
      {/* Link normal (no <Link>) para forzar una carga completa del servidor. */}
      <a href={retryHref} className="btn btn--primary">
        Reintentar
      </a>
      <Link href="/" className="btn btn--ghost">
        Ir al inicio
      </Link>
    </section>
  );
}
