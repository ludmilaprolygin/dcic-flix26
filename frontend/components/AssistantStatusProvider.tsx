"use client";

import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from "react";
import { apiGet } from "@/lib/client-api";
import type { ChatStatus } from "@/lib/types";

// Disponibilidad de las funciones con LLM (asistente cinéfilo y traducción),
// compartida por toda la app: si el servicio no está, la UI no las ofrece.
// Se consulta `/api/chat/status` periódicamente, al volver a la pestaña y
// cuando una llamada al LLM falla (`recheck`).

const POLL_AVAILABLE_MS = 30_000;
const POLL_UNAVAILABLE_MS = 10_000;
const RECHECK_MIN_MS = 3_000;

interface AssistantStatusValue {
  /** `null` hasta la primera respuesta (mientras tanto no se ofrece nada). */
  status: ChatStatus | null;
  /** El modelo responde: se puede traducir. */
  llmAvailable: boolean;
  /** Modelo y catálogo listos: se puede chatear. */
  chatReady: boolean;
  /** Reconsultar ya (p. ej. después de un error del LLM). */
  recheck: () => void;
}

const UNAVAILABLE: ChatStatus = { ready: false, llm: false, model: null, catalogTitles: 0 };

const AssistantStatusContext = createContext<AssistantStatusValue>({
  status: null,
  llmAvailable: false,
  chatReady: false,
  recheck: () => {},
});

export function AssistantStatusProvider({ children }: { children: React.ReactNode }) {
  const [status, setStatus] = useState<ChatStatus | null>(null);
  const [trigger, setTrigger] = useState(0);
  const lastCheck = useRef(0);

  useEffect(() => {
    const controller = new AbortController();
    let timer: ReturnType<typeof setTimeout> | undefined;

    const check = async () => {
      clearTimeout(timer);
      lastCheck.current = Date.now();
      let next: ChatStatus;
      try {
        next = await apiGet<ChatStatus>("/api/chat/status", controller.signal);
      } catch {
        if (controller.signal.aborted) return;
        next = UNAVAILABLE; // backend caído: tampoco hay asistente
      }
      setStatus(next);
      timer = setTimeout(check, next.llm ? POLL_AVAILABLE_MS : POLL_UNAVAILABLE_MS);
    };

    const onVisible = () => {
      if (document.visibilityState === "visible" && Date.now() - lastCheck.current > RECHECK_MIN_MS) {
        void check();
      }
    };

    void check();
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      controller.abort();
      clearTimeout(timer);
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, [trigger]);

  const recheck = useCallback(() => {
    if (Date.now() - lastCheck.current > RECHECK_MIN_MS) setTrigger((n) => n + 1);
  }, []);

  const value = useMemo(
    () => ({
      status,
      llmAvailable: status?.llm === true,
      chatReady: status?.ready === true,
      recheck,
    }),
    [status, recheck],
  );
  return <AssistantStatusContext value={value}>{children}</AssistantStatusContext>;
}

export function useAssistantStatus(): AssistantStatusValue {
  return useContext(AssistantStatusContext);
}
