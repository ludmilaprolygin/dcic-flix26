import { z } from "zod";

const optionalSearch = z.preprocess(
  (value) => (typeof value === "string" && value.trim() === "" ? undefined : value),
  z.string().trim().max(120).optional()
);

export const paginationQuerySchema = z.object({
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(100).default(20)
});

export const movieListQuerySchema = paginationQuerySchema.extend({
  genre: optionalSearch,
  search: optionalSearch
});

export const userListQuerySchema = paginationQuerySchema.extend({
  search: optionalSearch
});

export function paginationMetadata(page: number, limit: number, totalItems: number) {
  return {
    page,
    pageSize: limit,
    totalItems,
    totalPages: Math.ceil(totalItems / limit),
    hasPreviousPage: page > 1,
    hasNextPage: page * limit < totalItems
  };
}

export function queryError(issues: { message: string; path: PropertyKey[] }[]) {
  return {
    error: "invalid_query",
    message: "Los parámetros de consulta no son válidos.",
    details: issues.map((issue) => ({
      field: issue.path.join("."),
      message: issue.message
    }))
  };
}
