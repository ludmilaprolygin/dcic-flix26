"use client";

import Link from "next/link";
import { useI18n } from "@/components/LanguageProvider";
import { PosterImage } from "@/components/PosterImage";
import { CommunityBadge, ImdbBadge } from "@/components/Ratings";
import type { MovieSummary } from "@/lib/types";

export function MovieCard({ movie, eager = false }: { movie: MovieSummary; eager?: boolean }) {
  const { genre } = useI18n();
  return (
    <Link href={`/movie/${movie.id}`} className="card">
      <div className="card__poster">
        <PosterImage src={movie.poster} title={movie.title} eager={eager} />
        <div className="card__overlay">
          {movie.plot && <p className="card__plot">{movie.plot}</p>}
        </div>
      </div>
      <div className="card__body">
        <h3 className="card__title">{movie.title}</h3>
        <p className="card__meta">
          {[movie.year, movie.genres.slice(0, 2).map(genre).join(" · ")].filter(Boolean).join(" — ")}
        </p>
        <div className="card__stats">
          <CommunityBadge stats={movie.reviews} compact />
          <ImdbBadge imdb={movie.imdb} compact />
        </div>
      </div>
    </Link>
  );
}
