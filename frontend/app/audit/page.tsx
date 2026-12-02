import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import { BackendUnavailable } from "@/components/BackendUnavailable";
import { Pagination } from "@/components/Pagination";
import {
  entityLabel,
  formatAuditValue,
  parseSource,
  ruleLabel,
  rulesWithCounts,
  SOURCE_LABELS,
} from "@/lib/audit";
import { BackendError, backendGet } from "@/lib/backend";
import { query } from "@/lib/client-api";
import { pluralize } from "@/lib/format";
import type { AuditDetail, AuditSource, AuditSummary, Paginated } from "@/lib/types";

// Ruta oculta de auditoría: se accede sólo por URL directa (no hay enlaces
// desde la navegación pública) y se excluye de buscadores. Filtros y página
// viven en la URL (?rule&source&page) para que cada vista sea compartible.

export const metadata: Metadata = {
  title: "Auditoría del saneamiento",
  robots: { index: false, follow: false },
};

const PAGE_SIZE = 25;
const SOURCES: AuditSource[] = ["rule", "llm", "fallback"];
const dateTime = new Intl.DateTimeFormat("es-AR", { dateStyle: "medium", timeStyle: "short" });

function single(value: string | string[] | undefined): string | null {
  const v = Array.isArray(value) ? value[0] : value;
  return v?.trim() ? v.trim() : null;
}

function pageNumber(value: string | null): number {
  const n = Number(value);
  return Number.isInteger(n) && n >= 1 ? n : 1;
}

function formatDateTime(iso: string | null): string | null {
  if (!iso) return null;
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? null : dateTime.format(d);
}

async function loadSummary(): Promise<AuditSummary> {
  try {
    return await backendGet<AuditSummary>("/api/audit/summary");
  } catch (err) {
    // 404 = todavía no hay corrida; cualquier otro error se propaga.
    if (err instanceof BackendError && err.status === 404) return { available: false, run: null };
    throw err;
  }
}

export default async function AuditPage({ searchParams }: PageProps<"/audit">) {
  const params = await searchParams;
  const rule = single(params.rule);
  const source = parseSource(single(params.source));
  const page = pageNumber(single(params.page));
  const keep = { rule, source };
  const href = (next: Partial<typeof keep>) => `/audit${query({ ...keep, ...next })}#detalle`;

  let summary: AuditSummary;
  let details: Paginated<AuditDetail> | null = null;
  try {
    summary = await loadSummary();
    if (summary.available && summary.run) {
      details = await backendGet<Paginated<AuditDetail>>(
        `/api/audit/details${query({ page, limit: PAGE_SIZE, rule, source })}`,
      );
    }
  } catch {
    return <BackendUnavailable retryHref={`/audit${query({ ...keep, page: page > 1 ? page : null })}`} />;
  }

  const run = summary.available ? summary.run : null;
  if (!run || !details) {
    return (
      <section className="state">
        <h1>Todavía no hay una corrida de saneamiento</h1>
        <p>El agente aún no terminó de procesar el dataset. Cuando lo haga, acá vas a ver el resumen y el detalle de cada corrección.</p>
        <a href="/audit" className="btn btn--primary">
          Reintentar
        </a>
      </section>
    );
  }

  if (details.total > 0 && page > details.totalPages) {
    redirect(`/audit${query({ ...keep, page: details.totalPages > 1 ? details.totalPages : null })}`);
  }

  const rules = rulesWithCounts(run.metrics);
  const total = rules.reduce((sum, r) => sum + r.count, 0);
  const started = formatDateTime(run.startedAt);
  const finished = formatDateTime(run.finishedAt);
  const sourceCounts = run.sources ? SOURCES.filter((s) => run.sources?.[s] !== undefined) : [];

  return (
    <div className="audit">
      <header className="audit__head">
        <p className="audit__eyebrow">Vista interna · no enlazada</p>
        <h1 className="audit__title">Auditoría del saneamiento</h1>
        <dl className="audit__run">
          <div>
            <dt>Corrida</dt>
            <dd className="audit__mono">{run.runId}</dd>
          </div>
          <div>
            <dt>Estado</dt>
            <dd>
              <span className={`audit__status audit__status--${run.status}`}>{run.status}</span>
            </dd>
          </div>
          {run.datasetVersion && (
            <div>
              <dt>Dataset</dt>
              <dd className="audit__mono">{run.datasetVersion}</dd>
            </div>
          )}
          {started && (
            <div>
              <dt>Inicio</dt>
              <dd>{started}</dd>
            </div>
          )}
          {finished && (
            <div>
              <dt>Fin</dt>
              <dd>{finished}</dd>
            </div>
          )}
        </dl>
      </header>

      <section className="audit__section" aria-labelledby="audit-metrics">
        <div className="audit__section-head">
          <h2 id="audit-metrics">Resumen macro</h2>
          <span className="muted">{pluralize(total, "registro saneado", "registros saneados")}</span>
        </div>
        <ul className="audit__metrics">
          {rules.map(({ id, rule: info, count }) => {
            const active = rule === id;
            return (
              <li key={id}>
                <Link
                  href={href({ rule: active ? null : id })}
                  className={`metric${active ? " metric--active" : ""}${count === 0 ? " metric--zero" : ""}`}
                  aria-current={active ? "true" : undefined}
                  scroll={false}
                >
                  <span className="metric__value">{count.toLocaleString("es-AR")}</span>
                  <span className="metric__label">{info?.label ?? id}</span>
                  {info && <span className="metric__desc">{info.description}</span>}
                </Link>
              </li>
            );
          })}
        </ul>
        {sourceCounts.length > 0 && (
          <p className="audit__sources muted">
            Por origen:{" "}
            {sourceCounts.map((s, i) => (
              <span key={s}>
                {i > 0 && " · "}
                <span className={`source source--${s}`}>{SOURCE_LABELS[s]}</span>{" "}
                {(run.sources?.[s] ?? 0).toLocaleString("es-AR")}
              </span>
            ))}
          </p>
        )}
      </section>

      <section className="audit__section" id="detalle" aria-labelledby="audit-details">
        <div className="audit__section-head">
          <h2 id="audit-details">Detalle de registros</h2>
          <span className="muted">
            {pluralize(details.total, "registro", "registros")}
            {details.totalPages > 1 &&
              ` · página ${page.toLocaleString("es-AR")} de ${details.totalPages.toLocaleString("es-AR")}`}
          </span>
        </div>

        <div className="audit__filters">
          <nav className="audit__rule-filter" aria-label="Filtrar por tipo de anomalía">
            <Link href={href({ rule: null })} className={`chip${rule === null ? " chip--active" : ""}`} scroll={false}>
              Todas
            </Link>
            {rules
              .filter((r) => r.count > 0 || r.id === rule)
              .map(({ id }) => (
                <Link
                  key={id}
                  href={href({ rule: id })}
                  className={`chip${rule === id ? " chip--active" : ""}`}
                  scroll={false}
                >
                  {ruleLabel(id)}
                </Link>
              ))}
          </nav>
          <nav className="audit__source-filter" aria-label="Filtrar por origen">
            <span className="muted">Origen:</span>
            <Link href={href({ source: null })} className={`chip${source === null ? " chip--active" : ""}`} scroll={false}>
              Todos
            </Link>
            {SOURCES.map((s) => (
              <Link
                key={s}
                href={href({ source: s })}
                className={`chip${source === s ? " chip--active" : ""}`}
                scroll={false}
              >
                {SOURCE_LABELS[s]}
              </Link>
            ))}
          </nav>
        </div>

        {details.items.length === 0 ? (
          <p className="catalog__empty">No hay registros para este filtro.</p>
        ) : (
          <ul className="audit__list">
            {details.items.map((d) => (
              <li key={d.id}>
                <AuditRow detail={d} />
              </li>
            ))}
          </ul>
        )}

        <Pagination
          page={page}
          totalPages={details.totalPages}
          basePath="/audit"
          params={keep}
          anchor="detalle"
          label="Paginación del detalle de auditoría"
        />
      </section>
    </div>
  );
}

function AuditValue({ value }: { value: unknown }) {
  const { text, empty, block } = formatAuditValue(value);
  if (block) return <pre className="audit-value audit-value--block">{text}</pre>;
  return <code className={`audit-value${empty ? " audit-value--empty" : ""}`}>{text}</code>;
}

function AuditRow({ detail: d }: { detail: AuditDetail }) {
  const inferred = d.source !== "rule";
  // Las películas fusionadas por deduplicación ya no existen: sin link.
  const entityHref = d.entity === "movie" && d.ruleId !== "movies.dedupe" ? `/movie/${encodeURIComponent(d.entityId)}` : null;
  const preview = (v: unknown) => {
    const { text } = formatAuditValue(v);
    return text.length > 40 ? `${text.slice(0, 40).replace(/\s+/g, " ")}…` : text.replace(/\s+/g, " ");
  };

  return (
    <details className="audit-row">
      <summary className="audit-row__summary">
        <span className={`source source--${d.source}`}>{SOURCE_LABELS[d.source] ?? d.source}</span>
        <span className="audit-row__rule">{ruleLabel(d.ruleId)}</span>
        <span className="audit-row__target muted">
          {entityLabel(d.entity)} <span className="audit__mono">{d.entityId}</span>
          {d.field && (
            <>
              {" · "}
              <span className="audit__mono">{d.field}</span>
            </>
          )}
        </span>
        <span className="audit-row__change audit__mono">
          <span className="audit-row__before">{preview(d.before)}</span>
          <span aria-hidden="true"> → </span>
          <span className="sr-only"> pasó a </span>
          <span className="audit-row__after">{preview(d.after)}</span>
        </span>
      </summary>

      <div className="audit-row__body">
        <div className="audit-row__compare">
          <div>
            <h3>Valor anterior</h3>
            <AuditValue value={d.before} />
          </div>
          <div>
            <h3>Valor nuevo</h3>
            <AuditValue value={d.after} />
          </div>
        </div>

        <div className={`audit-row__reason${inferred ? " audit-row__reason--llm" : ""}`}>
          <h3>{d.source === "llm" ? "Justificación del modelo" : d.source === "fallback" ? "Justificación (fallback léxico)" : "Motivo"}</h3>
          <p>{d.reason ?? "Sin motivo registrado."}</p>
          {(d.llmModel || d.confidence !== null) && (
            <p className="muted audit-row__llm-meta">
              {d.llmModel && (
                <>
                  Modelo <span className="audit__mono">{d.llmModel}</span>
                </>
              )}
              {d.llmModel && d.confidence !== null && " · "}
              {d.confidence !== null && <>Confianza {Math.round(d.confidence * 100)}%</>}
            </p>
          )}
        </div>

        <p className="audit-row__meta muted">
          Regla <span className="audit__mono">{d.ruleId}</span>
          {entityHref && (
            <>
              {" · "}
              <Link href={entityHref} className="link-btn">
                Ver película
              </Link>
            </>
          )}
        </p>
      </div>
    </details>
  );
}
