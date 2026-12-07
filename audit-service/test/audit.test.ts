import type { Db } from "mongodb";
import { afterEach, describe, expect, it, vi } from "vitest";
import { createApp } from "../src/app.js";

type Doc = Record<string, unknown>;

function makeApp({
  run = null as Doc | null,
  details = [] as Doc[],
  sourceCounts = [] as { _id: unknown; count: number }[],
  total = details.length
} = {}) {
  const cursor = {
    sort: vi.fn().mockReturnThis(),
    skip: vi.fn().mockReturnThis(),
    limit: vi.fn().mockReturnThis(),
    toArray: vi.fn().mockResolvedValue(details)
  };
  const runs = { findOne: vi.fn().mockResolvedValue(run) };
  const auditDetails = {
    find: vi.fn().mockReturnValue(cursor),
    countDocuments: vi.fn().mockResolvedValue(total),
    aggregate: vi.fn().mockReturnValue({ toArray: vi.fn().mockResolvedValue(sourceCounts) })
  };
  const db = {
    collection: vi.fn((name: string) => (name === "audit_runs" ? runs : auditDetails))
  } as unknown as Db;
  const app = createApp(db);
  return { app, runs, auditDetails, cursor };
}

const run = {
  _id: "x",
  runId: "run-1",
  datasetVersion: "sha256:abc",
  status: "completed",
  startedAt: new Date("2026-12-01T10:00:00Z"),
  finishedAt: new Date("2026-12-01T10:01:00Z"),
  metrics: { moviesDeduplicated: 3, titlesNormalized: 7, bogus: "nope" }
};

describe("audit-service", () => {
  let app: ReturnType<typeof makeApp>["app"] | undefined;
  afterEach(async () => {
    await app?.close();
    app = undefined;
  });

  it("reports no run available yet", async () => {
    const ctx = makeApp();
    app = ctx.app;
    const response = await app.inject({ method: "GET", url: "/api/audit/summary" });
    expect(response.statusCode).toBe(200);
    expect(response.json()).toEqual({ available: false, run: null });
  });

  it("returns the latest run with metrics and source totals", async () => {
    const ctx = makeApp({
      run,
      sourceCounts: [
        { _id: "rule", count: 10 },
        { _id: null, count: 2 },
        { _id: "llm", count: 4 }
      ]
    });
    app = ctx.app;
    const response = await app.inject({ method: "GET", url: "/api/audit/summary" });
    expect(response.json()).toEqual({
      available: true,
      run: {
        runId: "run-1",
        datasetVersion: "sha256:abc",
        status: "completed",
        startedAt: "2026-12-01T10:00:00.000Z",
        finishedAt: "2026-12-01T10:01:00.000Z",
        metrics: { moviesDeduplicated: 3, titlesNormalized: 7 },
        sources: { rule: 12, llm: 4 }
      }
    });
    expect(ctx.runs.findOne).toHaveBeenCalledWith({}, { sort: { startedAt: -1, _id: -1 } });
  });

  it("paginates and filters details by rule and source", async () => {
    const ctx = makeApp({
      run,
      total: 45,
      details: [
        {
          _id: "d1",
          runId: "run-1",
          ruleId: "reviews.rating_imputed",
          entity: "review",
          entityId: "r1",
          field: "rating",
          before: null,
          after: 4,
          reason: "Tono muy positivo",
          source: "llm",
          llmModel: "llama3.2",
          confidence: 0.8
        }
      ]
    });
    app = ctx.app;
    const response = await app.inject({
      method: "GET",
      url: "/api/audit/details?page=3&limit=20&rule=reviews.rating_imputed&source=llm"
    });
    expect(response.statusCode).toBe(200);
    expect(response.json()).toEqual({
      items: [
        {
          id: "d1",
          runId: "run-1",
          ruleId: "reviews.rating_imputed",
          entity: "review",
          entityId: "r1",
          field: "rating",
          before: null,
          after: 4,
          reason: "Tono muy positivo",
          source: "llm",
          llmModel: "llama3.2",
          confidence: 0.8
        }
      ],
      page: 3,
      limit: 20,
      total: 45,
      totalPages: 3
    });
    const filter = { runId: "run-1", ruleId: "reviews.rating_imputed", source: "llm" };
    expect(ctx.auditDetails.find).toHaveBeenCalledWith(filter);
    expect(ctx.auditDetails.countDocuments).toHaveBeenCalledWith(filter);
    expect(ctx.cursor.skip).toHaveBeenCalledWith(40);
  });

  it("treats details without source as rule output", async () => {
    const ctx = makeApp({ run, details: [{ _id: "d2", runId: "run-1", ruleId: "x", entity: "movie", entityId: "m1" }] });
    app = ctx.app;
    const response = await app.inject({ method: "GET", url: "/api/audit/details?source=rule" });
    expect(ctx.auditDetails.find).toHaveBeenCalledWith({ runId: "run-1", source: { $in: ["rule", null] } });
    expect(response.json().items[0]).toMatchObject({ source: "rule", field: null, reason: null, before: null });
  });

  it("returns an empty page when there is no run", async () => {
    const ctx = makeApp();
    app = ctx.app;
    const response = await app.inject({ method: "GET", url: "/api/audit/details" });
    expect(response.json()).toEqual({ items: [], page: 1, limit: 20, total: 0, totalPages: 0 });
  });

  it("rejects invalid query parameters", async () => {
    const ctx = makeApp({ run });
    app = ctx.app;
    const response = await app.inject({ method: "GET", url: "/api/audit/details?limit=500&source=human" });
    expect(response.statusCode).toBe(400);
    expect(response.json().error).toBe("invalid_query");
  });

  it("refuses writes", async () => {
    const ctx = makeApp({ run });
    app = ctx.app;
    for (const method of ["POST", "PUT", "PATCH", "DELETE"] as const) {
      const response = await app.inject({ method, url: "/api/audit/details" });
      expect(response.statusCode).toBe(405);
    }
    expect(ctx.auditDetails.find).not.toHaveBeenCalled();
  });
});
