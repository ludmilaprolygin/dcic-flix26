import type { FastifyInstance } from "fastify";
import type { Db, Document } from "mongodb";
import {
  paginationMetadata,
  queryError,
  userListQuerySchema
} from "../lib/pagination.js";

const syntheticUsers = Array.from(
  { length: 2000 },
  (_, index) => `usr_${String(index + 1).padStart(4, "0")}`
);

const USER_NAMES_TTL_MS = 5 * 60_000;

export interface UserProfile {
  id: string;
  name: string | null;
}

/**
 * Nombre de cada usuario tomado de sus reseñas (`user_name` en las históricas,
 * `userName` si existe en las nuevas). Se cachea unos minutos.
 */
function createUserNames(db: Db, ttlMs = USER_NAMES_TTL_MS) {
  const reviews = db.collection<Document>("reviews");
  let cached: { at: number; value: Promise<Map<string, string>> } | null = null;

  return () => {
    const now = Date.now();
    if (!cached || now - cached.at > ttlMs) {
      const value = reviews
        .aggregate([
          {
            $project: {
              userId: { $ifNull: ["$user_id", "$userId"] },
              name: { $ifNull: ["$user_name", "$userName"] }
            }
          },
          { $match: { userId: { $type: "string" }, name: { $type: "string", $ne: "" } } },
          { $group: { _id: "$userId", name: { $first: "$name" } } }
        ])
        .toArray()
        .then((rows) => new Map(rows.map((row) => [String(row._id), String(row.name)])));
      value.catch(() => {
        cached = null;
      });
      cached = { at: now, value };
    }
    return cached.value;
  };
}

export function registerUserRoutes(app: FastifyInstance, db: Db) {
  const userNames = createUserNames(db);

  app.get("/api/users", async (request, reply) => {
    const parsedQuery = userListQuerySchema.safeParse(request.query);
    if (!parsedQuery.success) {
      return reply.code(400).send(queryError(parsedQuery.error.issues));
    }

    const { page, limit, search } = parsedQuery.data;
    let names: Map<string, string>;
    try {
      names = await userNames();
    } catch (error) {
      // Sin nombres la lista sigue sirviendo: se devuelven sólo los ids.
      request.log.warn({ err: error }, "No se pudieron leer los nombres de usuario");
      names = new Map();
    }

    const users: UserProfile[] = syntheticUsers.map((id) => ({ id, name: names.get(id) ?? null }));
    const needle = search?.toLowerCase();
    const matchingUsers = needle
      ? users.filter(
          (user) =>
            user.id.toLowerCase().includes(needle) || user.name?.toLowerCase().includes(needle)
        )
      : users;
    const offset = (page - 1) * limit;

    return {
      items: matchingUsers.slice(offset, offset + limit),
      pagination: paginationMetadata(page, limit, matchingUsers.length)
    };
  });
}
