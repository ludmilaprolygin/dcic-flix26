import type { FastifyInstance } from "fastify";
import {
  paginationMetadata,
  queryError,
  userListQuerySchema
} from "../lib/pagination.js";

const syntheticUsers = Array.from(
  { length: 2000 },
  (_, index) => `usr_${String(index + 1).padStart(4, "0")}`
);

export function registerUserRoutes(app: FastifyInstance) {
  app.get("/api/users", async (request, reply) => {
    const parsedQuery = userListQuerySchema.safeParse(request.query);
    if (!parsedQuery.success) {
      return reply.code(400).send(queryError(parsedQuery.error.issues));
    }

    const { page, limit, search } = parsedQuery.data;
    const matchingUsers = search
      ? syntheticUsers.filter((userId) =>
          userId.toLowerCase().includes(search.toLowerCase())
        )
      : syntheticUsers;
    const offset = (page - 1) * limit;

    return {
      items: matchingUsers.slice(offset, offset + limit),
      pagination: paginationMetadata(page, limit, matchingUsers.length)
    };
  });
}
