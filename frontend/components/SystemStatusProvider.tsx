"use client";

import { createContext, useContext, useEffect, useState } from "react";
import { apiGet } from "@/lib/client-api";
import type { SystemPhase, SystemStatus } from "@/lib/types";

// Estado del ciclo de vida (`/api/status`) compartido por toda la app. Hace
// polling cada ~2 s mientras el sistema no está listo; en READY baja la
// frecuencia. Al pasar a READY los componentes se re-renderizan solos, sin
// recargar la página.

const POLL_PENDING_MS = 2000;
const POLL_READY_MS = 30000;
const POLL_ERROR_MS = 5000;

export const PHASE_LABEL: Record<SystemPhase, string> = {
  BOOTSTRAPPING: "Iniciando servicios",
  CLEANING: "Curando el catálogo",
  INDEXING: "Entrenando el recomendador",
  READY: "Listo",
};

interface SystemStatusValue {
  /** `null` mientras no hubo una respuesta válida. */
  status: SystemStatus | null;
  ready: boolean;
}

const SystemStatusContext = createContext<SystemStatusValue>({ status: null, ready: false });

export function SystemStatusProvider({ children }: { children: React.ReactNode }) {
  const [status, setStatus] = useState<SystemStatus | null>(null);

  useEffect(() => {
    let timer: ReturnType<typeof setTimeout>;
    let controller: AbortController;

    const poll = async () => {
      controller = new AbortController();
      let delay = POLL_ERROR_MS;
      try {
        const next = await apiGet<SystemStatus>("/api/status", controller.signal);
        setStatus(next);
        delay = next.phase === "READY" ? POLL_READY_MS : POLL_PENDING_MS;
      } catch {
        if (controller.signal.aborted) return;
      }
      timer = setTimeout(poll, delay);
    };

    poll();
    return () => {
      clearTimeout(timer);
      controller?.abort();
    };
  }, []);

  return (
    <SystemStatusContext value={{ status, ready: status?.phase === "READY" }}>{children}</SystemStatusContext>
  );
}

export function useSystemStatus(): SystemStatusValue {
  return useContext(SystemStatusContext);
}
