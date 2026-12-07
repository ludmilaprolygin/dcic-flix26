import cors from "@fastify/cors";
import Fastify from "fastify";
import type { Db } from "mongodb";
import { registerMovieRoutes } from "./routes/movies.js";
import { registerStatusRoutes } from "./routes/status.js";
import { registerUserRoutes } from "./routes/users.js";

export function createApp(db: Db) {
  const app = Fastify({ logger: true });

  app.register(cors, { origin: true });
  app.get("/healthz", async () => ({ status: "ok" }));

  registerMovieRoutes(app, db);
  registerStatusRoutes(app, db);
  registerUserRoutes(app);

  return app;
}
