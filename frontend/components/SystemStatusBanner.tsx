"use client";

import { useEffect, useState } from "react";
import { PHASE_LABEL, useSystemStatus } from "@/components/SystemStatusProvider";
import type { SystemPhase } from "@/lib/types";

// Aviso global del estado transitorio. Visible mientras el sistema está en
// BOOTSTRAPPING / CLEANING / INDEXING; al pasar a READY muestra una
// confirmación breve y se retira solo. En un arranque tibio (READY desde la
// primera respuesta) no aparece nunca.

const READY_NOTICE_MS = 4000;
const STEPS: SystemPhase[] = ["BOOTSTRAPPING", "CLEANING", "INDEXING"];

export function SystemStatusBanner() {
  const { status } = useSystemStatus();
  const phase = status?.phase ?? null;

  // Fase anterior para detectar la transición a READY (ajuste de estado
  // durante el render, sin efecto intermedio).
  const [prevPhase, setPrevPhase] = useState<SystemPhase | null>(null);
  const [justReady, setJustReady] = useState(false);
  if (phase !== prevPhase) {
    setPrevPhase(phase);
    if (phase === "READY" && prevPhase !== null && prevPhase !== "READY") setJustReady(true);
  }

  useEffect(() => {
    if (!justReady) return;
    const t = setTimeout(() => setJustReady(false), READY_NOTICE_MS);
    return () => clearTimeout(t);
  }, [justReady]);

  if (!status) return null;

  if (status.phase === "READY") {
    if (!justReady) return null;
    return (
      <div className="status-banner status-banner--ready" role="status">
        <span className="status-banner__check" aria-hidden="true">
          ✓
        </span>
        <div>
          <p className="status-banner__title">Todo listo</p>
          <p className="status-banner__detail">Recomendaciones y reseñas habilitadas.</p>
        </div>
      </div>
    );
  }

  const percent = status.progress?.percent;
  const detail = status.progress?.detail;
  const step = STEPS.indexOf(status.phase);

  return (
    <div className="status-banner" role="status" aria-live="polite">
      <span className="status-banner__pulse" aria-hidden="true" />
      <div className="status-banner__body">
        <p className="status-banner__title">
          {PHASE_LABEL[status.phase]}
          {percent != null && <span className="status-banner__percent"> · {Math.round(percent)}%</span>}
          <span className="status-banner__step muted">
            {" "}
            (paso {step + 1} de {STEPS.length})
          </span>
        </p>
        {detail && <p className="status-banner__detail">{detail}</p>}
        <div
          className={`status-banner__progress${percent == null ? " status-banner__progress--indeterminate" : ""}`}
          aria-hidden="true"
        >
          <span style={percent != null ? { width: `${Math.min(100, Math.max(0, percent))}%` } : undefined} />
        </div>
        <p className="status-banner__hint">
          Podés explorar el catálogo y leer reseñas. Las recomendaciones y el envío de reseñas se habilitan solos al
          terminar.
        </p>
      </div>
    </div>
  );
}
