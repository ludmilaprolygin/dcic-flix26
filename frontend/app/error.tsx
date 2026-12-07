"use client";

import { useI18n } from "@/components/LanguageProvider";

export default function ErrorPage({ reset }: { error: Error; reset: () => void }) {
  const { t } = useI18n();
  return (
    <section className="state">
      <h1>{t("error.title")}</h1>
      <p>{t("error.text")}</p>
      <button className="btn btn--primary" onClick={reset}>
        {t("common.retry")}
      </button>
    </section>
  );
}
