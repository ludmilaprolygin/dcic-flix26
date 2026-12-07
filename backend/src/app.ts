import cors from "@fastify/cors";
import Fastify from "fastify";
import type { Db } from "mongodb";
import { registerAuditRoutes } from "./routes/audit.js";
import { registerChatRoutes } from "./routes/chat.js";
import { registerGenreRoutes } from "./routes/genres.js";
import { registerMovieRoutes } from "./routes/movies.js";
import { registerRecommendationRoutes } from "./routes/recommendations.js";
import { registerStatusRoutes } from "./routes/status.js";
import { registerTranslateRoutes } from "./routes/translate.js";
import { registerUserRoutes } from "./routes/users.js";

export function createApp(db: Db) {
  const app = Fastify({ logger: true });

  app.register(cors, { origin: true });
  app.get("/healthz", async () => ({ status: "ok" }));
  registerAuditRoutes(app);
  registerChatRoutes(app);
  registerTranslateRoutes(app);

  registerMovieRoutes(app, db);
  registerStatusRoutes(app, db);
  registerUserRoutes(app, db);
  registerGenreRoutes(app, db);
  registerRecommendationRoutes(app, db);

  return app;
}
