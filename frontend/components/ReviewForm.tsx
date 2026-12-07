"use client";

import { useState } from "react";
import { useI18n } from "@/components/LanguageProvider";
import { useSystemStatus } from "@/components/SystemStatusProvider";
import { useActiveUser } from "@/components/UserProvider";
import { ApiError, apiPost, uuid } from "@/lib/client-api";
import type { I18n } from "@/lib/i18n";
import type { InteractionAccepted, InteractionInput, Review } from "@/lib/types";

// Voto (1–5) + reseña en una sola acción. El POST sólo espera el 202 del
// backend (publicación en RabbitMQ); la escritura en Mongo la hace el
// ingest-worker en segundo plano, así que la UI nunca queda bloqueada.

export const COMMENT_MAX = 2000;
const RATINGS = [1, 2, 3, 4, 5] as const;

type SendState =
  | { kind: "idle" }
  | { kind: "sending" }
  | { kind: "accepted" }
  | { kind: "error"; message: string; retryable: boolean };

function errorMessage(err: unknown, t: I18n["t"]): { message: string; retryable: boolean } {
  if (err instanceof ApiError) {
    if (err.status === 409) {
      return { message: t("reviewForm.err409"), retryable: true };
    }
    if (err.status === 503) {
      return { message: t("reviewForm.err503"), retryable: true };
    }
    if (err.status === 400 || err.status === 404 || err.status === 422) {
      return { message: err.message, retryable: false };
    }
  }
  return { message: t("reviewForm.errNetwork"), retryable: true };
}

export function ReviewForm({ movieId, onAccepted }: { movieId: string; onAccepted: (review: Review) => void }) {
  const { t, tn } = useI18n();
  const { user, openPicker } = useActiveUser();
  const { status, ready, refresh } = useSystemStatus();
  const [rating, setRating] = useState(0);
  const [hover, setHover] = useState(0);
  const [comment, setComment] = useState("");
  const [touched, setTouched] = useState(false);
  const [state, setState] = useState<SendState>({ kind: "idle" });
  // Misma clave mientras no cambie el contenido: un reintento tras un error
  // de red no genera un segundo evento si el primero sí llegó al broker.
  const [idempotencyKey, setIdempotencyKey] = useState<string | null>(null);
  // La clave identifica un envío de un usuario concreto: si cambia el perfil,
  // un reintento es otra interacción y no debe deduplicarse con la anterior.
  const [keyOwner, setKeyOwner] = useState(user?.id ?? null);
  if ((user?.id ?? null) !== keyOwner) {
    setKeyOwner(user?.id ?? null);
    setIdempotencyKey(null);
    if (state.kind !== "sending") setState({ kind: "idle" });
  }

  const sending = state.kind === "sending";
  const disabled = !ready || !user || sending;
  const ratingInvalid = touched && (rating < 1 || rating > 5);

  const edit = (apply: () => void) => {
    apply();
    setIdempotencyKey(null);
    if (state.kind !== "sending") setState({ kind: "idle" });
  };

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setTouched(true);
    if (!user || !ready || sending || !Number.isInteger(rating) || rating < 1 || rating > 5) return;

    const key = idempotencyKey ?? uuid();
    setIdempotencyKey(key);
    setState({ kind: "sending" });

    const body: InteractionInput = { userId: user.id, rating, comment: comment.trim() };
    try {
      await apiPost<InteractionAccepted>(`/api/movies/${encodeURIComponent(movieId)}/reviews`, body, {
        idempotencyKey: key,
      });
      onAccepted({
        id: key,
        userId: user.id,
        userName: user.name,
        rating,
        comment: body.comment,
        createdAt: new Date().toISOString(),
      });
      setState({ kind: "accepted" });
      setRating(0);
      setComment("");
      setTouched(false);
      setIdempotencyKey(null);
    } catch (err) {
      // El backend rechaza con 409/503 si el catálogo dejó de estar READY:
      // refrescar el estado ya deshabilita el formulario sin esperar al polling.
      if (err instanceof ApiError && (err.status === 409 || err.status === 503)) refresh();
      setState({ kind: "error", ...errorMessage(err, t) });
    }
  };

  const shown = hover || rating;

  return (
    <form className="review-form" onSubmit={submit} noValidate aria-busy={sending}>
      {!ready && (
        <p className="review-form__notice" role="status">
          <span className="review-form__spinner" aria-hidden="true" />
          {t("reviewForm.notReady")}
          {status && status.phase !== "READY" && <> · {t(`phase.${status.phase}`)}</>}
          {status?.progress?.percent != null && <> ({Math.round(status.progress.percent)}%)</>}
        </p>
      )}
      {ready && user === null && (
        <p className="review-form__notice">
          {t("reviewForm.pickProfile")}{" "}
          <button type="button" className="link-btn" onClick={openPicker}>
            {t("reviewForm.pickProfileButton")}
          </button>
        </p>
      )}

      <fieldset className="review-form__rating" disabled={disabled} aria-describedby={ratingInvalid ? "rating-error" : undefined}>
        <legend>
          {t("reviewForm.yourRating")}
          {user && <span className="muted"> {t("reviewForm.as", { name: user.name ?? user.id })}</span>}
        </legend>
        <div className="star-picker" onMouseLeave={() => setHover(0)}>
          {RATINGS.map((n) => (
            <label key={n} className={`star-picker__star${n <= shown ? " star-picker__star--on" : ""}`} onMouseEnter={() => setHover(n)}>
              <input
                type="radio"
                name="rating"
                value={n}
                checked={rating === n}
                onChange={() => edit(() => setRating(n))}
                className="sr-only"
              />
              <span aria-hidden="true">★</span>
              <span className="sr-only">
                {tn("reviewForm.stars", n)} ({t(`rating.${n}`)})
              </span>
            </label>
          ))}
          <span className="star-picker__label" aria-hidden="true">
            {shown ? t(`rating.${shown as (typeof RATINGS)[number]}`) : ""}
          </span>
        </div>
        {ratingInvalid && (
          <p id="rating-error" className="review-form__error">
            {t("reviewForm.ratingError")}
          </p>
        )}
      </fieldset>

      <label className="review-form__field">
        <span className="sr-only">{t("reviewForm.yourReview")}</span>
        <textarea
          value={comment}
          onChange={(e) => edit(() => setComment(e.target.value))}
          maxLength={COMMENT_MAX}
          rows={4}
          placeholder={t("reviewForm.placeholder")}
          disabled={disabled}
        />
        <span className="review-form__count muted">
          {comment.length}/{COMMENT_MAX}
        </span>
      </label>

      <div className="review-form__actions">
        <button type="submit" className="btn btn--primary" disabled={disabled}>
          {sending
            ? t("reviewForm.sending")
            : state.kind === "error" && state.retryable
              ? t("common.retry")
              : t("reviewForm.publish")}
        </button>
        <div aria-live="polite" className="review-form__feedback">
          {state.kind === "accepted" && (
            <p className="review-form__ok">{t("reviewForm.accepted")}</p>
          )}
          {state.kind === "error" && <p className="review-form__error">{state.message}</p>}
        </div>
      </div>
    </form>
  );
}
