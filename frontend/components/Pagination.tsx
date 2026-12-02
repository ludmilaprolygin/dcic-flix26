import Form from "next/form";
import Link from "next/link";
import { query } from "@/lib/client-api";
import { type SortKey, sortParam } from "@/lib/sort";

// Paginación del catálogo por URL (?page=N): cada página es navegable y
// compartible. Los links llevan #catalogo para aterrizar en la grilla.

type Item = number | "gap";

/** 1 … p-2 p-1 [p] p+1 p+2 … N (rellena huecos de un solo número). */
function pageItems(page: number, total: number): Item[] {
  const wanted = new Set([1, total]);
  for (let p = page - 2; p <= page + 2; p++) if (p >= 1 && p <= total) wanted.add(p);
  const sorted = [...wanted].sort((a, b) => a - b);
  const items: Item[] = [];
  sorted.forEach((p, i) => {
    const prev = sorted[i - 1];
    if (prev !== undefined && p - prev === 2) items.push(p - 1);
    else if (prev !== undefined && p - prev > 2) items.push("gap");
    items.push(p);
  });
  return items;
}

export function Pagination({
  page,
  totalPages,
  genre,
  q,
  sort,
}: {
  page: number;
  totalPages: number;
  genre: string | null;
  q: string | null;
  sort: SortKey;
}) {
  if (totalPages <= 1) return null;
  const sortValue = sortParam(sort);
  const href = (p: number) => `/${query({ genre, q, sort: sortValue, page: p > 1 ? p : null })}#catalogo`;

  return (
    <nav className="pagination" aria-label="Paginación del catálogo">
      <ul className="pagination__list">
        <li>
          {page > 1 ? (
            <Link href={href(page - 1)} className="pagination__step" rel="prev">
              ‹ <span className="pagination__step-label">Anterior</span>
            </Link>
          ) : (
            <span className="pagination__step" aria-disabled="true">
              ‹ <span className="pagination__step-label">Anterior</span>
            </span>
          )}
        </li>
        {pageItems(page, totalPages).map((item, i) =>
          item === "gap" ? (
            <li key={`gap-${i}`} className="pagination__gap" aria-hidden="true">
              …
            </li>
          ) : (
            <li key={item}>
              <Link
                href={href(item)}
                className={`pagination__page${item === page ? " pagination__page--active" : ""}`}
                aria-current={item === page ? "page" : undefined}
                aria-label={`Página ${item}`}
              >
                {item.toLocaleString("es-AR")}
              </Link>
            </li>
          ),
        )}
        <li>
          {page < totalPages ? (
            <Link href={href(page + 1)} className="pagination__step" rel="next">
              <span className="pagination__step-label">Siguiente</span> ›
            </Link>
          ) : (
            <span className="pagination__step" aria-disabled="true">
              <span className="pagination__step-label">Siguiente</span> ›
            </span>
          )}
        </li>
      </ul>

      <Form action="/" className="pagination__jump">
        {genre && <input type="hidden" name="genre" value={genre} />}
        {q && <input type="hidden" name="q" value={q} />}
        {sortValue && <input type="hidden" name="sort" value={sortValue} />}
        <label>
          Ir a la página
          <input type="number" name="page" min={1} max={totalPages} placeholder={String(page)} required />
        </label>
        <span className="muted">de {totalPages.toLocaleString("es-AR")}</span>
        <button type="submit" className="btn btn--ghost">
          Ir
        </button>
      </Form>
    </nav>
  );
}
