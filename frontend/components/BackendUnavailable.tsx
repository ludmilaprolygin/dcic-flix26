import Link from "next/link";
import { getI18n } from "@/lib/i18n/server";

export async function BackendUnavailable({ retryHref }: { retryHref: string }) {
  const { t } = await getI18n();
  return (
    <section className="state">
      <h1>{t("backend.title")}</h1>
      <p>{t("backend.text")}</p>
      {/* Link normal (no <Link>) para forzar una carga completa del servidor. */}
      <a href={retryHref} className="btn btn--primary">
        {t("common.retry")}
      </a>
      <Link href="/" className="btn btn--ghost">
        {t("common.goHome")}
      </Link>
    </section>
  );
}
