import Link from "next/link";

export default function NotFound() {
  return (
    <section className="state">
      <h1>No encontramos lo que buscabas</h1>
      <p>La película no existe o el enlace es incorrecto.</p>
      <Link href="/" className="btn btn--primary">
        Volver al catálogo
      </Link>
    </section>
  );
}
