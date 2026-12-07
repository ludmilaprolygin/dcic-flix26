import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { cache } from "react";
import { BackendUnavailable } from "@/components/BackendUnavailable";
import { PosterImage } from "@/components/PosterImage";
import { CommunityBadge, ImdbBadge } from "@/components/Ratings";
import { SimilarRow } from "@/components/Recommendations";
import { ReviewsSection } from "@/components/ReviewsSection";
import { TranslatedText } from "@/components/TranslatedText";
import { BackendError, backendGet } from "@/lib/backend";
import { formatDate, formatRuntime } from "@/lib/format";
import type { MovieDetail } from "@/lib/types";

type Result = { movie: MovieDetail } | { unavailable: true };

// cache(): generateMetadata y la página comparten una sola llamada al backend.
const loadMovie = cache(async (id: string): Promise<Result> => {
  try {
    return { movie: await backendGet<MovieDetail>(`/api/movies/${encodeURIComponent(id)}`) };
  } catch (err) {
    if (err instanceof BackendError && (err.status === 404 || err.status === 400)) notFound();
    return { unavailable: true };
  }
});

export async function generateMetadata({ params }: PageProps<"/movie/[id]">): Promise<Metadata> {
  const result = await loadMovie((await params).id);
  return "movie" in result ? { title: result.movie.title, description: result.movie.plot ?? undefined } : {};
}

export default async function MoviePage({ params }: PageProps<"/movie/[id]">) {
  const { id } = await params;
  const result = await loadMovie(id);
  if (!("movie" in result)) return <BackendUnavailable retryHref={`/movie/${encodeURIComponent(id)}`} />;
  const { movie } = result;

  const plot = movie.fullplot ?? movie.plot;
  // Se preservan en la traducción: el título y los nombres de la ficha.
  const names = [movie.title, ...movie.cast, ...movie.directors, ...movie.writers];
  const meta = [movie.year, movie.runtime ? formatRuntime(movie.runtime) : null, movie.rated].filter(Boolean);
  const facts: [string, string][] = (
    [
      ["Dirección", movie.directors.join(", ")],
      ["Guion", movie.writers.slice(0, 4).join(", ")],
      ["Estreno", movie.released ? formatDate(movie.released) : ""],
      ["Idiomas", movie.languages.join(", ")],
      ["Países", movie.countries.join(", ")],
      ["Premios", movie.awards ?? ""],
    ] as [string, string][]
  ).filter(([, value]) => value);

  return (
    <article className="detail">
      <div className="detail__backdrop" aria-hidden="true">
        {movie.poster && <div style={{ backgroundImage: `url("${movie.poster}")` }} />}
      </div>

      <div className="detail__top">
        <div className="detail__poster">
          <PosterImage src={movie.poster} title={movie.title} eager />
        </div>
        <div className="detail__info">
          <Link href="/" className="detail__back">
            ← Volver al catálogo
          </Link>
          <h1 className="detail__title">{movie.title}</h1>
          <p className="detail__meta">{meta.join(" · ")}</p>
          {movie.genres.length > 0 && (
            <ul className="detail__genres">
              {movie.genres.map((g) => (
                <li key={g}>
                  <Link href={`/?genre=${encodeURIComponent(g)}`} className="chip">
                    {g}
                  </Link>
                </li>
              ))}
            </ul>
          )}
          <div className="detail__stats">
            <CommunityBadge stats={movie.reviews} />
            <ImdbBadge imdb={movie.imdb} />
          </div>
          {plot && <TranslatedText className="detail__plot" text={plot} keep={names} />}
          {facts.length > 0 && (
            <dl className="detail__facts">
              {facts.map(([label, value]) => (
                <div key={label}>
                  <dt>{label}</dt>
                  <dd>{value}</dd>
                </div>
              ))}
            </dl>
          )}
        </div>
      </div>

      {movie.cast.length > 0 && (
        <section className="detail__section">
          <h2>Reparto</h2>
          <ul className="cast">
            {movie.cast.map((name) => (
              <li key={name} className="cast__item">
                <span className="cast__initial" aria-hidden="true">
                  {name[0]}
                </span>
                {name}
              </li>
            ))}
          </ul>
        </section>
      )}

      <div className="detail__section detail__section--wide">
        <SimilarRow movieId={movie.id} />
      </div>

      <section className="detail__section" id="resenas">
        <h2>
          Reseñas de la comunidad
          {movie.reviews.count > 0 && <span className="detail__count">{movie.reviews.count.toLocaleString("es-AR")}</span>}
        </h2>
        <ReviewsSection movieId={movie.id} keep={names} />
      </section>
    </article>
  );
}
