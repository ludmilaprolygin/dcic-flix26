import { BackendUnavailable } from "@/components/BackendUnavailable";
import { CatalogGrid } from "@/components/CatalogGrid";
import { GenreBar } from "@/components/GenreBar";
import { Hero } from "@/components/Hero";
import { RecommendedRow } from "@/components/Recommendations";
import { backendGet } from "@/lib/backend";
import { query } from "@/lib/client-api";
import { pluralize } from "@/lib/format";
import type { GenreList, MovieSummary, Paginated } from "@/lib/types";

const PAGE_SIZE = 24;

function single(value: string | string[] | undefined): string | null {
  const v = Array.isArray(value) ? value[0] : value;
  return v?.trim() ? v.trim() : null;
}

export default async function HomePage({ searchParams }: PageProps<"/">) {
  const params = await searchParams;
  const genre = single(params.genre);
  const q = single(params.q);

  let genres: GenreList;
  let movies: Paginated<MovieSummary>;
  try {
    [genres, movies] = await Promise.all([
      backendGet<GenreList>("/api/genres"),
      backendGet<Paginated<MovieSummary>>(`/api/movies${query({ page: 1, limit: PAGE_SIZE, genre, q })}`),
    ]);
  } catch {
    return <BackendUnavailable retryHref={`/${query({ genre, q })}`} />;
  }

  const filtered = genre !== null || q !== null;
  const featured = filtered ? undefined : movies.items.find((m) => m.poster && m.plot);
  const heading = q ? `Resultados para “${q}”` : (genre ?? "Catálogo completo");

  return (
    <>
      {featured ? <Hero movie={featured} /> : <div className="header-spacer" />}
      {!filtered && <RecommendedRow />}
      <section className="catalog">
        <div className="catalog__head">
          <h2 className="catalog__title">
            {heading}
            {genre && q && <span className="catalog__context"> en {genre}</span>}
          </h2>
          <span className="muted">{pluralize(movies.total, "película", "películas")}</span>
        </div>
        <GenreBar genres={genres.items} active={genre} q={q} />
        {movies.items.length === 0 ? (
          <p className="catalog__empty">No encontramos películas que coincidan. Probá con otro título o género.</p>
        ) : (
          <CatalogGrid key={`${genre}|${q}`} initial={movies} genre={genre} q={q} />
        )}
      </section>
    </>
  );
}
