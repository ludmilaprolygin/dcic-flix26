"use client";

export default function ErrorPage({ reset }: { error: Error; reset: () => void }) {
  return (
    <section className="state">
      <h1>Algo salió mal</h1>
      <p>Ocurrió un error inesperado al mostrar esta página.</p>
      <button className="btn btn--primary" onClick={reset}>
        Reintentar
      </button>
    </section>
  );
}
