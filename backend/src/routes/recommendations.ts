import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import { ObjectId, type Db, type Document } from "mongodb";
import { z } from "zod";
import { findMoviesInOrder, summariesWithStats } from "../lib/catalog.js";
import { queryError } from "../lib/pagination.js";

// Proxy al recomendador. Contrato esperado del servicio (RECOMMENDER_URL):
//   GET /recommendations/:userId?limit → { items, personalized }
//   GET /similar/:movieId?limit        → { items }
// donde `items` es una lista de ids de película (string) o de objetos con
// `movieId` (o `id`). Responde 503 mientras no terminó de indexar. El backend
// completa cada id con el resumen de la película y sus estadísticas.

const RECOMMENDER_TIMEOUT_MS = 3000;

const limitQuerySchema = z.object({
  limit: z.coerce.number().int().min(1).max(50).default(10)
});

const USER_ID_PATTERN = /^usr_(\d{4})$/;

function isKnownUser(value: string) {
  const match = USER_ID_PATTERN.exec(value);
  const numericId = match ? Number(match[1]) : 0;
  return numericId >= 1 && numericId <= 2000;
}

function parseMovieId(value: string) {
  return ObjectId.isValid(value) && value.length === 24 ? new ObjectId(value) : null;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** Ids de película válidos y sin repetir, en el orden del recomendador. */
function recommendedIds(body: unknown, exclude?: string) {
  const list = Array.isArray(body) ? body : isRecord(body) && Array.isArray(body.items) ? body.items : [];
  const seen = new Set<string>(exclude ? [exclude] : []);
  const ids: ObjectId[] = [];
  for (const item of list) {
    const raw = isRecord(item) ? (item.movieId ?? item.movie_id ?? item.id ?? item._id) : item;
    const id = typeof raw === "string" ? parseMovieId(raw) : null;
    if (id && !seen.has(id.toHexString())) {
      seen.add(id.toHexString());
      ids.push(id);
    }
  }
  return ids;
}

const notReady = {
  error: "recommender_not_ready",
  message: "El recomendador todavía se está preparando."
};

type RecommenderResult =
  | { ok: true; body: unknown }
  | { ok: false; status: number; body: unknown };

async function callRecommender(request: FastifyRequest, url: URL): Promise<RecommenderResult> {
  let response: Response;
  try {
    response = await fetch(url, {
      headers: { accept: "application/json" },
      signal: AbortSignal.timeout(RECOMMENDER_TIMEOUT_MS)
    });
  } catch (error) {
    request.log.warn({ err: error, url: url.pathname }, "recommender no disponible");
    return { ok: false, status: 503, body: notReady };
  }

  if (response.status === 404) {
    return { ok: true, body: { items: [] } };
  }
  if (!response.ok) {
    request.log.warn({ status: response.status, url: url.pathname }, "recommender respondió con error");
    return { ok: false, status: 503, body: notReady };
  }
  try {
    return { ok: true, body: await response.json() };
  } catch (error) {
    request.log.error({ err: error, url: url.pathname }, "Respuesta JSON inválida del recommender");
    return {
      ok: false,
      status: 502,
      body: {
        error: "invalid_recommender_response",
        message: "El recomendador devolvió una respuesta inválida."
      }
    };
  }
}

export function registerRecommendationRoutes(
  app: FastifyInstance,
  db: Db,
  recommenderUrl = process.env.RECOMMENDER_URL ?? "http://recommender:8000"
) {
  const serviceBaseUrl = new URL(recommenderUrl);
  const movies = db.collection<Document>("movies");
  const reviews = db.collection<Document>("reviews");
  const systemStatus = db.collection<Document & { _id: string }>("system_status");

  /** El recomendador sólo atiende en READY: es quien pasa el sistema de INDEXING a READY. */
  async function ensureReady(reply: FastifyReply) {
    const status = await systemStatus.findOne({ _id: "lifecycle" });
    if (status?.phase !== "READY") {
      reply.code(503).send(notReady);
      return false;
    }
    return true;
  }

  async function hydrate(ids: ObjectId[]) {
    return summariesWithStats(reviews, await findMoviesInOrder(movies, ids));
  }

  app.get<{ Params: { id: string } }>(
    "/api/users/:id/recommendations",
    async (request, reply) => {
      const parsedQuery = limitQuerySchema.safeParse(request.query);
      if (!parsedQuery.success) {
        return reply.code(400).send(queryError(parsedQuery.error.issues));
      }
      const userId = request.params.id;
      if (!isKnownUser(userId)) {
        return reply.code(404).send({
          error: "user_not_found",
          message: "No se encontró el usuario solicitado."
        });
      }
      if (!(await ensureReady(reply))) {
        return reply;
      }

      const { limit } = parsedQuery.data;
      const url = new URL(`/recommendations/${encodeURIComponent(userId)}`, serviceBaseUrl);
      url.searchParams.set("limit", String(limit));
      const result = await callRecommender(request, url);
      if (!result.ok) {
        return reply.code(result.status).send(result.body);
      }

      const personalized =
        isRecord(result.body) && typeof result.body.personalized === "boolean"
          ? result.body.personalized
          : true;
      return {
        items: await hydrate(recommendedIds(result.body).slice(0, limit)),
        personalized
      };
    }
  );

  app.get<{ Params: { id: string } }>("/api/movies/:id/similar", async (request, reply) => {
    const parsedQuery = limitQuerySchema.safeParse(request.query);
    if (!parsedQuery.success) {
      return reply.code(400).send(queryError(parsedQuery.error.issues));
    }
    const movieId = parseMovieId(request.params.id);
    const movie = movieId && (await movies.findOne({ _id: movieId }, { projection: { _id: 1 } }));
    if (!movieId || !movie) {
      return reply.code(404).send({
        error: "movie_not_found",
        message: "No se encontró la película solicitada."
      });
    }
    if (!(await ensureReady(reply))) {
      return reply;
    }

    const { limit } = parsedQuery.data;
    const url = new URL(`/similar/${movieId.toHexString()}`, serviceBaseUrl);
    url.searchParams.set("limit", String(limit));
    const result = await callRecommender(request, url);
    if (!result.ok) {
      return reply.code(result.status).send(result.body);
    }

    return {
      items: await hydrate(recommendedIds(result.body, movieId.toHexString()).slice(0, limit))
    };
  });
}
