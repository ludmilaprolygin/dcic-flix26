import Link from "next/link";
import { PosterImage } from "@/components/PosterImage";
import { TranslatedText } from "@/components/TranslatedText";
import { CommunityBadge, ImdbBadge } from "@/components/Ratings";
import { formatRuntime } from "@/lib/format";
import { getI18n } from "@/lib/i18n/server";
import type { MovieSummary } from "@/lib/types";

export async function Hero({ movie }: { movie: MovieSummary }) {
  const { t, genre } = await getI18n();
  const meta = [movie.year, movie.runtime ? formatRuntime(movie.runtime) : null, movie.rated].filter(Boolean);

  return (
    <section className="hero">
      {movie.poster && (
        <div className="hero__backdrop" aria-hidden="true" style={{ backgroundImage: `url("${movie.poster}")` }} />
      )}
      <div className="hero__shade" aria-hidden="true" />
      <div className="hero__content">
        <div className="hero__text">
          <p className="hero__eyebrow">{t("hero.featured")}</p>
          <h1 className="hero__title">{movie.title}</h1>
          <p className="hero__meta">
            {meta.join(" · ")}
            {movie.genres.length > 0 && <span className="hero__genres">{movie.genres.map(genre).join(" · ")}</span>}
          </p>
          <div className="hero__stats">
            <CommunityBadge stats={movie.reviews} />
            <ImdbBadge imdb={movie.imdb} />
          </div>
          {movie.plot && <TranslatedText className="hero__plot" text={movie.plot} keep={[movie.title]} />}
          <div className="hero__actions">
            <Link href={`/movie/${movie.id}`} className="btn btn--primary">
              ▶ {t("hero.details")}
            </Link>
            <Link href={`/movie/${movie.id}#resenas`} className="btn btn--glass">
              {t("hero.readReviews")}
            </Link>
          </div>
        </div>
        <div className="hero__poster">
          <PosterImage src={movie.poster} title={movie.title} eager />
        </div>
      </div>
    </section>
  );
}
