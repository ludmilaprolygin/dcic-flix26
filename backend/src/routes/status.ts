import type { FastifyInstance } from "fastify";
import type { Db, Document } from "mongodb";

const STATUS_ID = "lifecycle";
const SYSTEM_PHASES = ["BOOTSTRAPPING", "CLEANING", "INDEXING", "READY"] as const;

type SystemPhase = (typeof SYSTEM_PHASES)[number];

interface StatusProgress {
  percent: number | null;
  detail: string | null;
}

type SystemStatusDocument = Document & {
  _id: string;
  phase?: unknown;
  progress?: unknown;
};

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isSystemPhase(value: unknown): value is SystemPhase {
  return typeof value === "string" && SYSTEM_PHASES.some((phase) => phase === value);
}

function serializeProgress(value: unknown): StatusProgress | null {
  if (!isRecord(value)) {
    return null;
  }

  let percent: number | null = null;
  if (typeof value.percent === "number" && Number.isFinite(value.percent)) {
    percent = Math.min(100, Math.max(0, value.percent));
  } else if (
    typeof value.completed === "number" &&
    Number.isFinite(value.completed) &&
    typeof value.total === "number" &&
    Number.isFinite(value.total) &&
    value.total > 0
  ) {
    percent = Math.min(100, Math.max(0, (value.completed / value.total) * 100));
  }

  const detail =
    typeof value.detail === "string"
      ? value.detail
      : typeof value.stage === "string"
        ? value.stage
        : null;

  return percent === null && detail === null ? null : { percent, detail };
}

export function registerStatusRoutes(app: FastifyInstance, db: Db) {
  const statuses = db.collection<SystemStatusDocument>("system_status");

  app.get("/api/status", async (_request, reply) => {
    const status = await statuses.findOne({ _id: STATUS_ID });
    if (!status) {
      return reply.code(503).send({
        error: "system_status_unavailable",
        message: "El estado del sistema todavía no está disponible."
      });
    }

    if (!isSystemPhase(status.phase)) {
      app.log.error({ phase: status.phase }, "Invalid phase in system_status");
      return reply.code(500).send({
        error: "invalid_system_status",
        message: "El estado del sistema contiene una fase inválida."
      });
    }

    return {
      phase: status.phase,
      progress: status.phase === "READY" ? null : serializeProgress(status.progress)
    };
  });
}
