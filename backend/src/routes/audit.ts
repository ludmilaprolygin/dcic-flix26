import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import { z } from "zod";
import { queryError } from "../lib/pagination.js";

const AUDIT_TIMEOUT_MS = 5000;

const auditDetailsQuerySchema = z.object({
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(100).default(25),
  rule: z.string().trim().min(1).max(120).optional(),
  source: z.enum(["rule", "llm", "fallback"]).optional()
});

async function proxyAuditGet(
  app: FastifyInstance,
  request: FastifyRequest,
  reply: FastifyReply,
  url: URL
) {
  let response: Response;
  try {
    response = await fetch(url, {
      headers: { accept: "application/json" },
      signal: AbortSignal.timeout(AUDIT_TIMEOUT_MS)
    });
  } catch (error) {
    request.log.warn({ err: error, url: url.pathname }, "audit-service no disponible");
    return reply.code(503).send({
      error: "audit_service_unavailable",
      message: "El servicio de auditoría no está disponible."
    });
  }

  if (!response.ok) {
    const body = await response.json().catch(() => ({
      error: "audit_service_error",
      message: "El servicio de auditoría respondió con un error."
    }));
    const statusCode = response.status >= 500 ? 503 : response.status;
    request.log.warn(
      { status: response.status, url: url.pathname },
      "audit-service respondió con error"
    );
    return reply.code(statusCode).send(body);
  }

  try {
    return await response.json();
  } catch (error) {
    app.log.error({ err: error, url: url.pathname }, "Respuesta JSON inválida de audit-service");
    return reply.code(502).send({
      error: "invalid_audit_service_response",
      message: "El servicio de auditoría devolvió una respuesta inválida."
    });
  }
}

export function registerAuditRoutes(
  app: FastifyInstance,
  auditServiceUrl = process.env.AUDIT_SERVICE_URL ?? "http://audit-service:3002"
) {
  const serviceBaseUrl = new URL(auditServiceUrl);

  app.get("/api/audit/summary", async (request, reply) => {
    const url = new URL("/api/audit/summary", serviceBaseUrl);
    return proxyAuditGet(app, request, reply, url);
  });

  app.get("/api/audit/details", async (request, reply) => {
    const parsedQuery = auditDetailsQuerySchema.safeParse(request.query);
    if (!parsedQuery.success) {
      return reply.code(400).send(queryError(parsedQuery.error.issues));
    }

    const url = new URL("/api/audit/details", serviceBaseUrl);
    for (const [key, value] of Object.entries(parsedQuery.data)) {
      if (value !== undefined) {
        url.searchParams.set(key, String(value));
      }
    }
    return proxyAuditGet(app, request, reply, url);
  });
}
