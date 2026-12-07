"use client";

import { useEffect, useState } from "react";
import { Avatar } from "@/components/Avatar";
import { useI18n } from "@/components/LanguageProvider";
import { useActiveUser } from "@/components/UserProvider";
import { normalizePage, normalizeUser } from "@/lib/api-adapters";
import { apiGet, query } from "@/lib/client-api";
import type { Paginated, UserProfile } from "@/lib/types";

const PAGE_SIZE = 18;

type Load =
  | { status: "loading" }
  | { status: "error" }
  | { status: "ok"; data: Paginated<UserProfile> };

export function ProfilePicker() {
  const { user, setUser, pickerOpen, closePicker } = useActiveUser();
  if (!pickerOpen) return null;
  // Se remonta en cada apertura: arranca siempre con la búsqueda vacía.
  return <PickerDialog current={user ?? null} onPick={setUser} onClose={user ? closePicker : null} />;
}

function PickerDialog({
  current,
  onPick,
  onClose,
}: {
  current: UserProfile | null;
  onPick: (user: UserProfile) => void;
  onClose: (() => void) | null;
}) {
  const { t } = useI18n();
  const [search, setSearch] = useState("");
  const [term, setTerm] = useState("");
  const [page, setPage] = useState(1);
  const [items, setItems] = useState<UserProfile[]>([]);
  const [load, setLoad] = useState<Load>({ status: "loading" });
  const [retry, setRetry] = useState(0);

  // Debounce de la búsqueda.
  useEffect(() => {
    const t = setTimeout(() => {
      setTerm(search.trim());
      setPage(1);
    }, 250);
    return () => clearTimeout(t);
  }, [search]);

  useEffect(() => {
    const controller = new AbortController();
    apiGet<unknown>(`/api/users${query({ q: term, search: term, page, limit: PAGE_SIZE })}`, controller.signal)
      .then((raw) => normalizePage(raw, normalizeUser))
      .then((data) => {
        setItems((prev) => (page === 1 ? data.items : [...prev, ...data.items]));
        setLoad({ status: "ok", data });
      })
      .catch(() => {
        if (!controller.signal.aborted) setLoad({ status: "error" });
      });
    return () => controller.abort();
  }, [term, page, retry]);

  useEffect(() => {
    if (!onClose) return;
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  const hasMore = load.status === "ok" && load.data.page < load.data.totalPages;

  return (
    <div className="picker" role="dialog" aria-modal="true" aria-labelledby="picker-title">
      <div className="picker__inner">
        {onClose && (
          <button className="picker__close" onClick={onClose} aria-label={t("picker.close")}>
            ✕
          </button>
        )}
        <h1 id="picker-title" className="picker__title">
          {t("picker.title")}
        </h1>
        <p className="picker__subtitle">
          {t("picker.subtitle")}
        </p>

        <input
          className="picker__search"
          type="search"
          placeholder={t("picker.search")}
          value={search}
          onChange={(e) => {
            setSearch(e.target.value);
            setLoad({ status: "loading" });
          }}
          autoFocus
        />

        {load.status === "error" && items.length === 0 ? (
          <div className="picker__state">
            <p>{t("picker.loadError")}</p>
            <button
              className="btn btn--ghost"
              onClick={() => {
                setLoad({ status: "loading" });
                setRetry((n) => n + 1);
              }}
            >
              {t("common.retry")}
            </button>
          </div>
        ) : load.status === "ok" && items.length === 0 ? (
          <p className="picker__state">{t("picker.noMatch", { term })}</p>
        ) : (
          <ul className="picker__grid">
            {items.map((profile) => (
              <li key={profile.id}>
                <button
                  className={`profile${current?.id === profile.id ? " profile--active" : ""}`}
                  onClick={() => onPick(profile)}
                >
                  <Avatar id={profile.id} name={profile.name} size={96} />
                  <span className="profile__name">{profile.name ?? profile.id}</span>
                  {profile.name && <span className="profile__id">{profile.id}</span>}
                </button>
              </li>
            ))}
            {load.status === "loading" &&
              Array.from({ length: items.length === 0 ? 6 : 0 }, (_, i) => (
                <li key={`skeleton-${i}`} className="profile profile--skeleton" aria-hidden="true">
                  <span className="skeleton skeleton--circle" />
                  <span className="skeleton skeleton--line" />
                </li>
              ))}
          </ul>
        )}

        {hasMore && (
          <button className="btn btn--ghost picker__more"             onClick={() => {
              setLoad({ status: "loading" });
              setPage((p) => p + 1);
            }}
          >
            {t("picker.more")}
          </button>
        )}
      </div>
    </div>
  );
}
