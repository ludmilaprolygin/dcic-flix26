import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import Fastify from "fastify";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { registerTranslateRoutes } from "../src/routes/translate.js";

// Assistant falso: /translate devuelve 400 para "xx", 503 si el texto dice
// "caido" y, si no, el texto en mayúsculas.
let assistant: Server;
let assistantUrl: string;

beforeAll(async () => {
  assistant = createServer((req, res) => {
    let body = "";
    req.on("data", (chunk) => (body += chunk));
    req.on("end", () => {
      const data = JSON.parse(body) as { target: string; texts: string[] };
      res.setHeader("content-type", "application/json");
      if (data.target === "xx") {
        res.statusCode = 400;
        res.end(JSON.stringify({ error: "Idioma no soportado: xx" }));
        return;
      }
      if (data.texts.includes("caido")) {
        res.statusCode = 503;
        res.end(JSON.stringify({ error: "La traducción no está disponible en este momento." }));
        return;
      }
      res.end(JSON.stringify({ target: data.target, translations: data.texts.map((t) => t.toUpperCase()) }));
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
  registerTranslateRoutes(app, url);
  return app;
}

describe("POST /api/translate", () => {
  it("devuelve las traducciones del assistant", async () => {
    const res = await appWith(assistantUrl).inject({
      method: "POST",
      url: "/api/translate",
      payload: { target: "es", texts: ["hola", "chau"], keep: ["Neo"] }
    });
    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual({ target: "es", translations: ["HOLA", "CHAU"] });
  });

  it("valida el cuerpo", async () => {
    const res = await appWith(assistantUrl).inject({
      method: "POST",
      url: "/api/translate",
      payload: { target: "es", texts: [] }
    });
    expect(res.statusCode).toBe(400);
  });

  it("propaga el 400 de idioma no soportado", async () => {
    const res = await appWith(assistantUrl).inject({
      method: "POST",
      url: "/api/translate",
      payload: { target: "xx", texts: ["hola"] }
    });
    expect(res.statusCode).toBe(400);
    expect(res.json().error).toMatch(/no soportado/);
  });

  it("responde 503 si el LLM no está", async () => {
    const res = await appWith(assistantUrl).inject({
      method: "POST",
      url: "/api/translate",
      payload: { target: "es", texts: ["caido"] }
    });
    expect(res.statusCode).toBe(503);
  });

  it("responde 503 si el assistant no responde", async () => {
    const res = await appWith("http://127.0.0.1:9").inject({
      method: "POST",
      url: "/api/translate",
      payload: { target: "es", texts: ["hola"] }
    });
    expect(res.statusCode).toBe(503);
    expect(res.json().error).toMatch(/no está disponible/);
  });
});
