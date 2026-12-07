import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import Fastify from "fastify";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { registerAuditRoutes } from "../src/routes/audit.js";

let auditService: Server;
let auditServiceUrl: string;
let receivedDetailsUrl: string | undefined;
let summaryStatus = 200;

beforeAll(async () => {
  auditService = createServer((request, response) => {
    if (request.url === "/api/audit/summary") {
      if (summaryStatus === 404) {
        response.statusCode = 404;
        response.end("not found");
        return;
      }
      response.setHeader("content-type", "application/json");
      response.end(JSON.stringify({ available: true, run: { runId: "run-1", metrics: {} } }));
      return;
    }

    if (request.url?.startsWith("/api/audit/details")) {
      receivedDetailsUrl = request.url;
      response.setHeader("content-type", "application/json");
      response.end(JSON.stringify({ items: [], page: 2, limit: 10, total: 0, totalPages: 0 }));
      return;
    }

    response.statusCode = 404;
    response.end("not found");
  });
  await new Promise<void>((resolve) => auditService.listen(0, "127.0.0.1", resolve));
  auditServiceUrl = `http://127.0.0.1:${(auditService.address() as AddressInfo).port}`;
});

afterAll(() => {
  auditService.close();
});

function appWith(url: string) {
  const app = Fastify({ logger: false });
  registerAuditRoutes(app, url);
  return app;
}

describe("audit-service proxy", () => {
  it("proxies the summary response", async () => {
    const app = appWith(auditServiceUrl);
    const response = await app.inject({ method: "GET", url: "/api/audit/summary" });
    await app.close();

    expect(response.statusCode).toBe(200);
    expect(response.json()).toMatchObject({ available: true, run: { runId: "run-1" } });
  });

  it("forwards validated filters and pagination to the details endpoint", async () => {
    const app = appWith(auditServiceUrl);
    const response = await app.inject({
      method: "GET",
      url: "/api/audit/details?page=2&limit=10&rule=reviews.rating_imputed&source=llm"
    });
    await app.close();

    expect(response.statusCode).toBe(200);
    expect(receivedDetailsUrl).toBe(
      "/api/audit/details?page=2&limit=10&rule=reviews.rating_imputed&source=llm"
    );
    expect(response.json()).toMatchObject({ page: 2, limit: 10 });
  });

  it("rejects invalid detail filters before contacting the service", async () => {
    receivedDetailsUrl = undefined;
    const app = appWith(auditServiceUrl);
    const response = await app.inject({
      method: "GET",
      url: "/api/audit/details?page=0&limit=1000&source=invalid"
    });
    await app.close();

    expect(response.statusCode).toBe(400);
    expect(receivedDetailsUrl).toBeUndefined();
  });

  it("preserves a 404 when no audit run exists", async () => {
    summaryStatus = 404;
    const app = appWith(auditServiceUrl);
    const response = await app.inject({
      method: "GET",
      url: "/api/audit/summary"
    });
    await app.close();
    summaryStatus = 200;

    expect(response.statusCode).toBe(404);
  });

  it("returns 503 when the audit service cannot be reached", async () => {
    const app = appWith("http://127.0.0.1:1");
    const response = await app.inject({ method: "GET", url: "/api/audit/summary" });
    await app.close();

    expect(response.statusCode).toBe(503);
    expect(response.json().error).toBe("audit_service_unavailable");
  });
});
