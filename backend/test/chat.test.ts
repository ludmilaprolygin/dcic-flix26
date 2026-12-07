import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import Fastify from "fastify";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { registerChatRoutes } from "../src/routes/chat.js";

// Assistant falso: /chat/stream responde NDJSON en dos tandas (o 503 si el
// mensaje dice "caido") y /status responde listo.
let assistant: Server;
let assistantUrl: string;

beforeAll(async () => {
  assistant = createServer((req, res) => {
    let body = "";
    req.on("data", (chunk) => (body += chunk));
    req.on("end", () => {
      if (req.url === "/status") {
        res.setHeader("content-type", "application/json");
        res.end(JSON.stringify({ ready: true, llm: true, model: "test", catalogTitles: 3 }));
        return;
      }
      if (body.includes("caido")) {
        res.statusCode = 503;
        res.setHeader("content-type", "application/json");
        res.end(JSON.stringify({ error: "El asistente no está disponible" }));
        return;
      }
      res.setHeader("content-type", "application/x-ndjson");
      res.write(JSON.stringify({ type: "delta", text: "Hola" }) + "\n");
      setTimeout(() => {
        res.end(JSON.stringify({ type: "done", reply: "Hola", movies: [] }) + "\n");
      }, 20);
    });
  });
  await new Promise<void>((resolve) => assistant.listen(0, "127.0.0.1", resolve));
  assistantUrl = `http://127.0.0.1:${(assistant.address() as AddressInfo).port}`;
});

afterAll(() => {
  assistant.close();
});

function appWith(url: string) {
  const app = Fastify();
  registerChatRoutes(app, url);
  return app;
}

const userMessage = (content: string) => ({ messages: [{ role: "user", content }] });

describe("POST /api/chat", () => {
  it("reenvía el stream NDJSON del assistant", async () => {
    const res = await appWith(assistantUrl).inject({
      method: "POST",
      url: "/api/chat",
      payload: userMessage("hola")
    });
    expect(res.statusCode).toBe(200);
    expect(res.headers["content-type"]).toContain("application/x-ndjson");
    const events = res.body.trim().split("\n").map((line) => JSON.parse(line));
    expect(events.map((e) => e.type)).toEqual(["delta", "done"]);
  });

  it("valida que el último mensaje sea del usuario", async () => {
    const res = await appWith(assistantUrl).inject({
      method: "POST",
      url: "/api/chat",
      payload: { messages: [{ role: "assistant", content: "hola" }] }
    });
    expect(res.statusCode).toBe(400);
    expect(res.json().error).toMatch(/usuario/);
  });

  it("propaga el 503 del assistant con su mensaje", async () => {
    const res = await appWith(assistantUrl).inject({
      method: "POST",
      url: "/api/chat",
      payload: userMessage("caido")
    });
    expect(res.statusCode).toBe(503);
    expect(res.json().error).toBe("El asistente no está disponible");
  });

  it("responde 503 si el assistant no está levantado", async () => {
    const res = await appWith("http://127.0.0.1:1").inject({
      method: "POST",
      url: "/api/chat",
      payload: userMessage("hola")
    });
    expect(res.statusCode).toBe(503);
    expect(typeof res.json().error).toBe("string");
  });
});

describe("GET /api/chat/status", () => {
  it("devuelve el estado del assistant", async () => {
    const res = await appWith(assistantUrl).inject({ method: "GET", url: "/api/chat/status" });
    expect(res.json()).toMatchObject({ ready: true, llm: true });
  });

  it("informa no listo (200) si el assistant no responde", async () => {
    const res = await appWith("http://127.0.0.1:1").inject({ method: "GET", url: "/api/chat/status" });
    expect(res.statusCode).toBe(200);
    expect(res.json()).toMatchObject({ ready: false, llm: false });
  });
});
