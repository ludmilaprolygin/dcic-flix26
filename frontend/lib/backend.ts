// Cliente para Server Components y route handlers (sólo servidor). Habla
// directo con el backend por la red interna (fe_net); el navegador nunca ve
// BACKEND_URL.

const BACKEND_URL = process.env.BACKEND_URL ?? "http://localhost:3001";
const TIMEOUT_MS = 8000;

export class BackendError extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message);
    this.name = "BackendError";
  }
}

export function backendUrl(path: string): string {
  return new URL(path, BACKEND_URL).toString();
}

export async function backendGet<T>(path: string): Promise<T> {
  let res: Response;
  try {
    res = await fetch(backendUrl(path), {
      cache: "no-store",
      headers: { accept: "application/json" },
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
  } catch {
    throw new BackendError(503, "El backend no está disponible");
  }
  if (!res.ok) {
    throw new BackendError(res.status, `El backend respondió ${res.status} en ${path}`);
  }
  return (await res.json()) as T;
}
