"use client";

import { useEffect, useState } from "react";
import { ArrowUpToLine } from "lucide-react";
import { useI18n } from "@/components/LanguageProvider";

// Botón flotante "volver arriba": aparece al bajar más de una pantalla.
export function BackToTop() {
  const { t } = useI18n();
  const [visible, setVisible] = useState(false);

  useEffect(() => {
    const onScroll = () => setVisible(window.scrollY > window.innerHeight);
    onScroll();
    window.addEventListener("scroll", onScroll, { passive: true });
    return () => window.removeEventListener("scroll", onScroll);
  }, []);

  return (
    <button
      type="button"
      className={`back-to-top${visible ? " back-to-top--visible" : ""}`}
      onClick={() => window.scrollTo({ top: 0, behavior: "smooth" })}
      aria-label={t("common.backToTop")}
      title={t("common.backToTop")}
      tabIndex={visible ? 0 : -1}
      aria-hidden={!visible}
    >
      <ArrowUpToLine aria-hidden="true" />
    </button>
  );
}
