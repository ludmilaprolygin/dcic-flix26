import Link from "next/link";
import { query } from "@/lib/client-api";
import { getI18n } from "@/lib/i18n/server";
import { type SortKey, sortParam } from "@/lib/sort";

export async function GenreBar({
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
  const { t, genre: label } = await getI18n();
  // Cambiar de género conserva búsqueda y orden, y vuelve a la página 1.
  const href = (genre: string | null) => `/${query({ genre, q, sort: sortParam(sort) })}`;

  return (
    <nav className="genres" aria-label={t("genres.label")}>
      <Link href={href(null)} scroll={false} className={`chip${active === null ? " chip--active" : ""}`}>
        {t("genres.all")}
      </Link>
      {genres.map((genre) => (
        <Link
          key={genre}
          href={href(genre)}
          scroll={false}
          className={`chip${active === genre ? " chip--active" : ""}`}
          aria-current={active === genre ? "page" : undefined}
        >
          {label(genre)}
        </Link>
      ))}
    </nav>
  );
}
