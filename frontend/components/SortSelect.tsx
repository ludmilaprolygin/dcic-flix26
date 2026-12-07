"use client";

import { useRouter } from "next/navigation";
import { useTransition } from "react";
import { ChevronDown } from "lucide-react";
import { useI18n } from "@/components/LanguageProvider";
import { query } from "@/lib/client-api";
import { SORT_OPTIONS, type SortKey, parseSort, sortParam } from "@/lib/sort";

// Selector de orden del catálogo. Conserva género y búsqueda, y vuelve a la
// página 1 (el orden cambia qué hay en cada página).
export function SortSelect({ value, genre, q }: { value: SortKey; genre: string | null; q: string | null }) {
  const { t } = useI18n();
  const router = useRouter();
  const [pending, startTransition] = useTransition();

  const onChange = (next: SortKey) =>
    startTransition(() => router.push(`/${query({ genre, q, sort: sortParam(next) })}`, { scroll: false }));

  return (
    <label className={`sort${pending ? " sort--pending" : ""}`}>
      <span className="sort__label">{t("sort.label")}</span>
      <select value={value} onChange={(e) => onChange(parseSort(e.target.value))} aria-busy={pending}>
        {(Object.keys(SORT_OPTIONS) as SortKey[]).map((key) => (
          <option key={key} value={key}>
            {t(`sort.${key}`)}
          </option>
        ))}
      </select>
      <ChevronDown className="sort__chevron" aria-hidden="true" />
    </label>
  );
}
