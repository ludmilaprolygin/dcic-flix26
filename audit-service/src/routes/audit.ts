import type { FastifyInstance } from "fastify";
import type { Db, Document, Filter } from "mongodb";
import { z } from "zod";

// Contrato consumido por la ruta oculta `/audit` del frontend (a través del
// proxy del backend): ver frontend/lib/types.ts (AuditSummary, AuditDetail).

const SOURCES = ["rule", "llm", "fallback"] as const;
type AuditSource = (typeof SOURCES)[number];

const optionalText = z.preprocess(
  (value) => (typeof value === "string" && value.trim() === "" ? undefined : value),
  z.string().trim().max(120).optional()
);

const summaryQuerySchema = z.object({
  runId: optionalText
});

const detailsQuerySchema = z.object({
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(100).default(20),
  runId: optionalText,
  rule: optionalText,
  source: z.preprocess(
    (value) => (value === "" ? undefined : value),
    z.enum(SOURCES).optional()
  ),
  entity: optionalText
});

function queryError(issues: { message: string; path: PropertyKey[] }[]) {
  return {
    error: "invalid_query",
    message: "Los parámetros de consulta no son válidos.",
    details: issues.map((issue) => ({
      field: issue.path.join("."),
      message: issue.message
    }))
  };
}

function isoOrNull(value: unknown): string | null {
  if (value instanceof Date) return value.toISOString();
  return typeof value === "string" ? value : null;
}

function stringOrNull(value: unknown): string | null {
  return typeof value === "string" && value !== "" ? value : null;
}

function numberOrNull(value: unknown): number | null {
  return typeof value === "number" && Number.isFinite(value) ? value : null;
}

function normalizeMetrics(value: unknown): Record<string, number> {
  if (!value || typeof value !== "object") return {};
  const metrics: Record<string, number> = {};
  for (const [ruleId, count] of Object.entries(value)) {
    if (typeof count === "number" && Number.isFinite(count)) metrics[ruleId] = count;
  }
  return metrics;
}

function normalizeSource(value: unknown): AuditSource {
  return SOURCES.includes(value as AuditSource) ? (value as AuditSource) : "rule";
}

export function toAuditDetail(doc: Document) {
  return {
    id: String(doc._id),
    runId: String(doc.runId ?? ""),
    ruleId: String(doc.ruleId ?? ""),
    entity: String(doc.entity ?? ""),
    entityId: String(doc.entityId ?? ""),
    field: stringOrNull(doc.field),
    before: doc.before ?? null,
    after: doc.after ?? null,
    reason: stringOrNull(doc.reason),
    source: normalizeSource(doc.source),
    llmModel: stringOrNull(doc.llmModel),
    confidence: numberOrNull(doc.confidence)
  };
}

export function registerAuditRoutes(app: FastifyInstance, db: Db) {
  const runs = db.collection("audit_runs");
  const details = db.collection("audit_details");

  /** La corrida pedida o, por defecto, la más reciente. */
  function findRun(runId: string | undefined) {
    return runId
      ? runs.findOne({ runId })
      : runs.findOne({}, { sort: { startedAt: -1, _id: -1 } });
  }

  app.get("/api/audit/summary", async (request, reply) => {
    const parsed = summaryQuerySchema.safeParse(request.query);
    if (!parsed.success) {
      return reply.code(400).send(queryError(parsed.error.issues));
    }

    const run = await findRun(parsed.data.runId);
    if (!run) {
      return { available: false, run: null };
    }

    const runId = String(run.runId);
    const sourceCounts = await details
      .aggregate<{ _id: unknown; count: number }>([
        { $match: { runId } },
        { $group: { _id: "$source", count: { $sum: 1 } } }
      ])
      .toArray();
    const sources: Partial<Record<AuditSource, number>> = {};
    for (const { _id, count } of sourceCounts) {
      const source = normalizeSource(_id);
      sources[source] = (sources[source] ?? 0) + count;
    }

    return {
      available: true,
      run: {
        runId,
        startedAt: isoOrNull(run.startedAt),
        finishedAt: isoOrNull(run.finishedAt),
        datasetVersion: stringOrNull(run.datasetVersion),
        status: String(run.status ?? "unknown"),
        metrics: normalizeMetrics(run.metrics),
        sources
      }
    };
  });

  app.get("/api/audit/details", async (request, reply) => {
    const parsed = detailsQuerySchema.safeParse(request.query);
    if (!parsed.success) {
      return reply.code(400).send(queryError(parsed.error.issues));
    }

    const { page, limit, rule, source, entity } = parsed.data;
    const run = await findRun(parsed.data.runId);
    if (!run) {
      return { items: [], page, limit, total: 0, totalPages: 0 };
    }

    const filter: Filter<Document> = { runId: String(run.runId) };
    if (rule) filter.ruleId = rule;
    if (entity) filter.entity = entity;
    // Registros sin `source` los escribió una regla (valor por defecto del agente).
    if (source === "rule") filter.source = { $in: ["rule", null] };
    else if (source) filter.source = source;

    const [total, docs] = await Promise.all([
      details.countDocuments(filter),
      details
        .find(filter)
        .sort({ _id: 1 })
        .skip((page - 1) * limit)
        .limit(limit)
        .toArray()
    ]);

    return {
      items: docs.map(toAuditDetail),
      page,
      limit,
      total,
      totalPages: Math.ceil(total / limit)
    };
  });
}
