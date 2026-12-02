import Link from "next/link";
import { query } from "@/lib/client-api";
import { type SortKey, sortParam } from "@/lib/sort";

export function GenreBar({
  genres,
  active,
  q,
  sort,
}: {
  genres: string[];
  active: string | null;
  q: string | null;
  sort: SortKey;
}) {
  // Cambiar de género conserva búsqueda y orden, y vuelve a la página 1.
  const href = (genre: string | null) => `/${query({ genre, q, sort: sortParam(sort) })}`;

  return (
    <nav className="genres" aria-label="Filtrar por género">
      <Link href={href(null)} scroll={false} className={`chip${active === null ? " chip--active" : ""}`}>
        Todos
      </Link>
      {genres.map((genre) => (
        <Link
          key={genre}
          href={href(genre)}
          scroll={false}
          className={`chip${active === genre ? " chip--active" : ""}`}
          aria-current={active === genre ? "page" : undefined}
        >
          {genre}
        </Link>
      ))}
    </nav>
  );
}
