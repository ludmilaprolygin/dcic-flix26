import { redirect } from "next/navigation";
import { BackendUnavailable } from "@/components/BackendUnavailable";
import { GenreBar } from "@/components/GenreBar";
import { Hero } from "@/components/Hero";
import { MovieCard } from "@/components/MovieCard";
import { Pagination } from "@/components/Pagination";
import { RecommendedRow } from "@/components/Recommendations";
import { SortSelect } from "@/components/SortSelect";
import { backendGet } from "@/lib/backend";
import { query } from "@/lib/client-api";
import { getI18n } from "@/lib/i18n/server";
import { DEFAULT_SORT, parseSort, sortParam } from "@/lib/sort";
import type { GenreList, MovieSummary, Paginated } from "@/lib/types";

const PAGE_SIZE = 24;

function single(value: string | string[] | undefined): string | null {
  const v = Array.isArray(value) ? value[0] : value;
  return v?.trim() ? v.trim() : null;
}

function pageNumber(value: string | null): number {
  const n = Number(value);
  return Number.isInteger(n) && n >= 1 ? n : 1;
}

export default async function HomePage({ searchParams }: PageProps<"/">) {
  const params = await searchParams;
  const { t, tn, genre: genreLabel } = await getI18n();
  const genre = single(params.genre);
  const q = single(params.q);
  const page = pageNumber(single(params.page));
  const sort = parseSort(single(params.sort));
  // Parámetros que se conservan en todos los links del catálogo.
  const keep = { genre, q, sort: sortParam(sort) };

  let genres: GenreList;
  let movies: Paginated<MovieSummary>;
  try {
    [genres, movies] = await Promise.all([
      backendGet<GenreList>("/api/genres"),
      backendGet<Paginated<MovieSummary>>(`/api/movies${query({ page, limit: PAGE_SIZE, genre, q, sort })}`),
    ]);
  } catch {
    return <BackendUnavailable retryHref={`/${query({ ...keep, page: page > 1 ? page : null })}`} />;
  }

  // Página fuera de rango (p. ej. ?page=9999): ir a la última.
  if (movies.total > 0 && page > movies.totalPages) {
    redirect(`/${query({ ...keep, page: movies.totalPages > 1 ? movies.totalPages : null })}`);
  }

  const filtered = genre !== null || q !== null;
  // Hero y recomendaciones sólo en la portada (página 1, sin filtros ni orden).
  const isFront = !filtered && page === 1 && sort === DEFAULT_SORT;
  const featured = isFront ? movies.items.find((m) => m.poster && m.plot) : undefined;
  const heading = q ? t("catalog.resultsFor", { q }) : genre ? genreLabel(genre) : t("catalog.all");

  return (
    <>
      {featured ? <Hero movie={featured} /> : <div className="header-spacer" />}
      {isFront && <RecommendedRow />}
      <section className="catalog" id="catalogo">
        <div className="catalog__head">
          <h2 className="catalog__title">
            {heading}
            {genre && q && <span className="catalog__context"> {t("catalog.inGenre", { genre: genreLabel(genre) })}</span>}
          </h2>
          <div className="catalog__tools">
            <span className="muted">
              {tn("catalog.movies", movies.total)}
              {movies.totalPages > 1 && ` · ${t("catalog.pageOf", { page, total: movies.totalPages })}`}
            </span>
            <SortSelect value={sort} genre={genre} q={q} />
          </div>
        </div>
        <GenreBar genres={genres.items} active={genre} q={q} sort={sort} />
        {movies.items.length === 0 ? (
          <p className="catalog__empty">{t("catalog.empty")}</p>
        ) : (
          <>
            <ul className="grid">
              {movies.items.map((movie, i) => (
                <li key={movie.id}>
                  <MovieCard movie={movie} eager={i < 6} />
                </li>
              ))}
            </ul>
            <Pagination
              page={page}
              totalPages={movies.totalPages}
              basePath="/"
              params={keep}
              anchor="catalogo"
              label={t("catalog.pagination")}
            />
          </>
        )}
      </section>
    </>
  );
}
