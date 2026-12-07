import { Readable } from "node:stream";
import type { ReadableStream as WebReadableStream } from "node:stream/web";
import type { FastifyInstance } from "fastify";
import { z } from "zod";

// Proxy hacia el servicio `assistant` (chat cinéfilo).
//
// POST /api/chat responde en streaming NDJSON, igual que el assistant:
//   {"type":"delta","text":"..."}            un fragmento de la respuesta
//   {"type":"done","reply":"...","movies":[...]}  respuesta final validada
//   {"type":"error","error":"..."}            se cortó a mitad de camino
// Si el assistant no puede ni empezar (LLM o Mongo caídos), responde 503
// con `{ error }` como el resto de la API.
//
// En CPU una respuesta tarda 20-40 s; el assistant controla el tiempo hasta
// el primer token. Acá sólo hay un tope total por si algo queda colgado.
const CHAT_MAX_MS = 120_000;
const STATUS_TIMEOUT_MS = 3_000;
const UNAVAILABLE = "El asistente no está disponible en este momento. Probá de nuevo en un rato.";

const chatBodySchema = z.object({
  messages: z
    .array(
      z.object({
        role: z.enum(["user", "assistant"]),
        content: z.string().trim().min(1).max(2000)
      })
    )
    .min(1)
    .max(40)
    .refine((messages) => messages.at(-1)?.role === "user", {
      message: "El último mensaje debe ser del usuario"
    })
});

export function registerChatRoutes(
  app: FastifyInstance,
  assistantUrl = process.env.ASSISTANT_URL ?? "http://assistant:8001"
) {
  app.post("/api/chat", async (request, reply) => {
    const parsed = chatBodySchema.safeParse(request.body);
    if (!parsed.success) {
      return reply.code(400).send({ error: parsed.error.issues[0]?.message ?? "Mensaje inválido" });
    }

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), CHAT_MAX_MS);
    // Si el navegador cierra la conexión, dejar de generar en el LLM.
    reply.raw.on("close", () => {
      clearTimeout(timer);
      if (!reply.raw.writableFinished) controller.abort();
    });

    let res: Response;
    try {
      res = await fetch(`${assistantUrl}/chat/stream`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(parsed.data),
        signal: controller.signal
      });
    } catch (error) {
      clearTimeout(timer);
      request.log.warn({ err: error }, "assistant no disponible");
      return reply.code(503).send({ error: UNAVAILABLE });
    }

    if (!res.ok || !res.body) {
      clearTimeout(timer);
      const data = (await res.json().catch(() => null)) as { error?: unknown } | null;
      request.log.warn({ status: res.status }, "assistant respondió con error");
      const error = typeof data?.error === "string" ? data.error : UNAVAILABLE;
      return reply.code(res.status === 400 ? 400 : 503).send({ error });
    }

    const body = Readable.fromWeb(res.body as WebReadableStream<Uint8Array>);
    body.on("error", (error) => request.log.warn({ err: error }, "stream del assistant cortado"));
    return reply
      .header("content-type", "application/x-ndjson; charset=utf-8")
      .header("cache-control", "no-cache")
      .send(body);
  });

  app.get("/api/chat/status", async (request) => {
    try {
      const res = await fetch(`${assistantUrl}/status`, {
        signal: AbortSignal.timeout(STATUS_TIMEOUT_MS)
      });
      if (res.ok) return await res.json();
    } catch (error) {
      request.log.debug({ err: error }, "assistant /status no responde");
    }
    // Siempre 200: el estado "no listo" es un dato para la UI, no un error.
    return { ready: false, llm: false, model: null, catalogTitles: 0 };
  });
}
