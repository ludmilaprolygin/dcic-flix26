import Link from "next/link";

function href(genre: string | null, q: string | null): string {
  const params = new URLSearchParams();
  if (genre) params.set("genre", genre);
  if (q) params.set("q", q);
  const qs = params.toString();
  return qs ? `/?${qs}` : "/";
}

export function GenreBar({ genres, active, q }: { genres: string[]; active: string | null; q: string | null }) {
  return (
    <nav className="genres" aria-label="Filtrar por género">
      <Link href={href(null, q)} scroll={false} className={`chip${active === null ? " chip--active" : ""}`}>
        Todos
      </Link>
      {genres.map((genre) => (
        <Link
          key={genre}
          href={href(genre, q)}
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
