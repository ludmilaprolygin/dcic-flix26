import Form from "next/form";
import Link from "next/link";
import { query } from "@/lib/client-api";
import { getI18n } from "@/lib/i18n/server";

// Paginación por URL (?page=N): cada página es navegable y compartible.
// `params` son los filtros que se conservan; `anchor` lleva a la lista.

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

export async function Pagination({
  page,
  totalPages,
  basePath,
  params,
  anchor,
  label,
}: {
  page: number;
  totalPages: number;
  basePath: string;
  params: Record<string, string | null>;
  anchor: string;
  label: string;
}) {
  if (totalPages <= 1) return null;
  const { t, num } = await getI18n();
  const href = (p: number) => `${basePath}${query({ ...params, page: p > 1 ? p : null })}#${anchor}`;

  return (
    <nav className="pagination" aria-label={label}>
      <ul className="pagination__list">
        <li>
          {page > 1 ? (
            <Link href={href(page - 1)} className="pagination__step" rel="prev">
              ‹ <span className="pagination__step-label">{t("pagination.prev")}</span>
            </Link>
          ) : (
            <span className="pagination__step" aria-disabled="true">
              ‹ <span className="pagination__step-label">{t("pagination.prev")}</span>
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
                aria-label={t("pagination.page", { n: item })}
              >
                {num(item)}
              </Link>
            </li>
          ),
        )}
        <li>
          {page < totalPages ? (
            <Link href={href(page + 1)} className="pagination__step" rel="next">
              <span className="pagination__step-label">{t("pagination.next")}</span> ›
            </Link>
          ) : (
            <span className="pagination__step" aria-disabled="true">
              <span className="pagination__step-label">{t("pagination.next")}</span> ›
            </span>
          )}
        </li>
      </ul>

      <Form action={basePath} className="pagination__jump">
        {Object.entries(params).map(([name, value]) =>
          value ? <input key={name} type="hidden" name={name} value={value} /> : null,
        )}
        <label>
          {t("pagination.jump")}
          <input type="number" name="page" min={1} max={totalPages} placeholder={String(page)} required />
        </label>
        <span className="muted">{t("pagination.of", { total: totalPages })}</span>
        <button type="submit" className="btn btn--ghost">
          {t("pagination.go")}
        </button>
      </Form>
    </nav>
  );
}
