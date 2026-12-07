import type { NextRequest } from "next/server";
import { backendUrl } from "@/lib/backend";

// Proxy del navegador hacia el backend: el cliente sólo conoce `/api/*` del
// propio frontend y BACKEND_URL se resuelve en runtime (no en el build).

const TIMEOUT_MS = 10000;
// El chat responde en streaming (20-40 s en CPU): un timeout corto cortaría
// la respuesta a mitad de camino. Tope total, y se cancela si el usuario se va.
const CHAT_MAX_MS = 120000;
const FORWARDED_HEADERS = ["accept", "content-type", "idempotency-key"];

async function proxy(req: NextRequest, ctx: RouteContext<"/api/[...path]">): Promise<Response> {
  const { path } = await ctx.params;
  const target = backendUrl(`/api/${path.map(encodeURIComponent).join("/")}${req.nextUrl.search}`);

  const headers = new Headers();
  for (const name of FORWARDED_HEADERS) {
    const value = req.headers.get(name);
    if (value) headers.set(name, value);
  }

  try {
    const res = await fetch(target, {
      method: req.method,
      headers,
      body: req.method === "GET" || req.method === "HEAD" ? undefined : await req.text(),
      cache: "no-store",
      signal:
        path[0] === "chat"
          ? AbortSignal.any([req.signal, AbortSignal.timeout(CHAT_MAX_MS)])
          : AbortSignal.timeout(TIMEOUT_MS),
    });
    return new Response(res.body, {
      status: res.status,
      headers: { "content-type": res.headers.get("content-type") ?? "application/json" },
    });
  } catch {
    return Response.json({ error: "El backend no está disponible" }, { status: 502 });
  }
}

export { proxy as GET, proxy as POST };
