import type { Db } from "mongodb";
import { afterEach, describe, expect, it, vi } from "vitest";
import { createApp } from "../src/app.js";

describe("GET /api/status", () => {
  let closeApp: (() => Promise<void>) | undefined;

  afterEach(async () => {
    await closeApp?.();
    closeApp = undefined;
  });

  function makeApp(status: Record<string, unknown> | null) {
    const statusCollection = {
      findOne: vi.fn().mockResolvedValue(status)
    };
    const db = {
      collection: vi.fn().mockReturnValue(statusCollection)
    } as unknown as Db;
    const app = createApp(db);
    closeApp = () => app.close();
    return { app, statusCollection };
  }

  it("returns the current phase and normalized progress", async () => {
    const { app, statusCollection } = makeApp({
      _id: "lifecycle",
      phase: "CLEANING",
      progress: { stage: "cleaning_movies", completed: 3, total: 4 }
    });

    const response = await app.inject({ method: "GET", url: "/api/status" });

    expect(response.statusCode).toBe(200);
    expect(response.json()).toEqual({
      phase: "CLEANING",
      progress: { percent: 75, detail: "cleaning_movies" }
    });
    expect(statusCollection.findOne).toHaveBeenCalledWith({ _id: "lifecycle" });
  });

  it("returns no progress after the system is ready", async () => {
    const { app } = makeApp({
      _id: "lifecycle",
      phase: "READY",
      progress: { stage: "complete", completed: 4, total: 4 }
    });

    const response = await app.inject({ method: "GET", url: "/api/status" });

    expect(response.statusCode).toBe(200);
    expect(response.json()).toEqual({ phase: "READY", progress: null });
  });

  it("reports when the lifecycle document has not been initialized", async () => {
    const { app } = makeApp(null);

    const response = await app.inject({ method: "GET", url: "/api/status" });

    expect(response.statusCode).toBe(503);
    expect(response.json()).toMatchObject({ error: "system_status_unavailable" });
  });
});
