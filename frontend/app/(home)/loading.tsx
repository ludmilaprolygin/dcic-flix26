import { getI18n } from "@/lib/i18n/server";

export default async function Loading() {
  const { t } = await getI18n();
  return (
    <div className="page-loading" role="status" aria-label={t("common.loading")}>
      <span className="spinner" />
    </div>
  );
}
