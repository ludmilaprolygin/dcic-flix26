import cors from "@fastify/cors";
import Fastify from "fastify";
import type { Db } from "mongodb";
import { registerChatRoutes } from "./routes/chat.js";
import { registerMovieRoutes } from "./routes/movies.js";
import { registerUserRoutes } from "./routes/users.js";

export function createApp(db: Db) {
  const app = Fastify({ logger: true });

  app.register(cors, { origin: true });
  app.get("/healthz", async () => ({ status: "ok" }));
  registerChatRoutes(app);

  registerMovieRoutes(app, db);
  registerUserRoutes(app);

  return app;
}
