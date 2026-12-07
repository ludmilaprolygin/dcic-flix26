import type { FastifyInstance } from "fastify";
import type { Db, Document } from "mongodb";

export function registerGenreRoutes(app: FastifyInstance, db: Db) {
  const movies = db.collection<Document>("movies");

  // Géneros distintos del catálogo (usa el índice `genres_1`). Si quedaron
  // valores compuestos sin sanear ("Action|Drama", "Action / Drama") se
  // separan, para no ofrecer combinaciones como si fueran géneros.
  app.get("/api/genres", async () => {
    const values: unknown[] = await movies.distinct("genres");
    const items = [
      ...new Set(
        values
          .filter((value): value is string => typeof value === "string")
          .flatMap((value) => value.split(/\s*[|/,]\s*/))
          .map((value) => value.trim())
          .filter((value) => value !== "")
      )
    ].sort((a, b) => a.localeCompare(b));
    return { items };
  });
}
