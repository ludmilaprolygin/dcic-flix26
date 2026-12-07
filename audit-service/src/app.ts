import Fastify from "fastify";
import type { Db } from "mongodb";
import { registerAuditRoutes } from "./routes/audit.js";

export function createApp(db: Db) {
  const app = Fastify({ logger: true });

  app.get("/healthz", async () => ({ status: "ok" }));
  registerAuditRoutes(app, db);

  // Servicio de sólo lectura: cualquier escritura se rechaza sin tocar la base.
  app.route({
    method: ["POST", "PUT", "PATCH", "DELETE"],
    url: "/*",
    handler: async (_request, reply) =>
      reply.code(405).header("allow", "GET, HEAD").send({
        error: "method_not_allowed",
        message: "El servicio de auditoría es de sólo lectura."
      })
  });

  return app;
}
