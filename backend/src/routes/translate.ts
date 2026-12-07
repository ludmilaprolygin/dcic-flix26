import type { FastifyInstance } from "fastify";
import { z } from "zod";

// Proxy hacia el servicio `assistant` (traducción de sinopsis y reseñas).
//
// POST /api/translate { target, texts[], keep?[], cachedOnly? }
//   200 { target, translations: (string | null)[] }  alineado con `texts`;
//       null = sin traducción (la UI muestra el original)
//   400 { error }  idioma no soportado o datos inválidos
//   503 { error }  el LLM no está disponible
//
// Con `cachedOnly` el assistant sólo consulta la caché (responde al instante).
// Si no, traduce con el LLM: ~30 s por sinopsis larga en CPU.
const TRANSLATE_MAX_MS = 100_000;
const CACHED_ONLY_MAX_MS = 5_000;
const UNAVAILABLE = "La traducción no está disponible en este momento.";

const translateBodySchema = z.object({
  target: z.string().trim().min(2).max(5),
  texts: z.array(z.string().max(5000)).min(1).max(20),
  keep: z.array(z.string().max(200)).max(40).optional(),
  cachedOnly: z.boolean().optional()
});

export function registerTranslateRoutes(
  app: FastifyInstance,
  assistantUrl = process.env.ASSISTANT_URL ?? "http://assistant:8001"
) {
  app.post("/api/translate", async (request, reply) => {
    const parsed = translateBodySchema.safeParse(request.body);
    if (!parsed.success) {
      return reply.code(400).send({ error: parsed.error.issues[0]?.message ?? "Pedido inválido" });
    }

    const controller = new AbortController();
    const timer = setTimeout(
      () => controller.abort(),
      parsed.data.cachedOnly ? CACHED_ONLY_MAX_MS : TRANSLATE_MAX_MS
    );
    // Si el navegador se va (cambió de página o de idioma), cortar el pedido.
    reply.raw.on("close", () => {
      if (!reply.raw.writableFinished) controller.abort();
    });

    try {
      const res = await fetch(`${assistantUrl}/translate`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(parsed.data),
        signal: controller.signal
      });
      const data = (await res.json().catch(() => null)) as { error?: unknown } | null;
      if (res.ok && data) return data;
      request.log.warn({ status: res.status }, "assistant /translate respondió con error");
      const error = typeof data?.error === "string" ? data.error : UNAVAILABLE;
      return reply.code(res.status === 400 ? 400 : 503).send({ error });
    } catch (error) {
      request.log.warn({ err: error }, "assistant /translate no disponible");
      return reply.code(503).send({ error: UNAVAILABLE });
    } finally {
      clearTimeout(timer);
    }
  });
}
