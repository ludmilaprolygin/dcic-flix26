"use client";

import Link from "next/link";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { Suspense, useEffect, useState } from "react";
import { Languages, Search } from "lucide-react";
import { useAssistantStatus } from "@/components/AssistantStatusProvider";
import { Avatar } from "@/components/Avatar";
import { useContentLanguage, useI18n } from "@/components/LanguageProvider";
import { LogoMark } from "@/components/Logo";
import { useActiveUser } from "@/components/UserProvider";
import { isAuditPath } from "@/lib/audit";
import { LANGUAGES, isContentLanguage } from "@/lib/languages";

export function Header() {
  const { t } = useI18n();
  const internal = isAuditPath(usePathname());
  const [scrolled, setScrolled] = useState(false);

  useEffect(() => {
    const onScroll = () => setScrolled(window.scrollY > 24);
    onScroll();
    window.addEventListener("scroll", onScroll, { passive: true });
    return () => window.removeEventListener("scroll", onScroll);
  }, []);

  return (
    <header className={`header${scrolled ? " header--solid" : ""}`}>
      <Link href="/" className="brand" aria-label={t("header.home")}>
        <LogoMark className="brand__mark" size={34} />
        <span className="brand__word">
          DCIC<span className="brand__dot">·</span>Flix
        </span>
      </Link>
      <div className="header__actions">
        {/* SearchBox lee la URL (useSearchParams) y necesita su propio límite de
            Suspense. ProfileButton queda afuera para hidratar junto con
            UserProvider y no desfasarse del usuario guardado. */}
        <Suspense fallback={<span className="search" aria-hidden="true" />}>
          <SearchBox />
        </Suspense>
        {!internal && <LanguageSelect />}
        <ProfileButton />
      </div>
    </header>
  );
}

function SearchBox() {
  const { t } = useI18n();
  const router = useRouter();
  const pathname = usePathname();
  const params = useSearchParams();
  const [value, setValue] = useState(params.get("q") ?? "");

  useEffect(() => {
    const term = value.trim();
    // Sólo navega si el texto cambió respecto de la URL. Esto cubre el montaje
    // inicial (también con el doble efecto de Strict Mode) sin depender de un
    // ref de "primer render".
    if (term === (params.get("q") ?? "")) return;
    const t = setTimeout(() => {
      const next = new URLSearchParams(pathname === "/" ? params.toString() : "");
      next.delete("page"); // una búsqueda nueva arranca en la página 1
      if (term) next.set("q", term);
      else next.delete("q");
      const qs = next.toString();
      const url = qs ? `/?${qs}` : "/";
      if (pathname === "/") router.replace(url, { scroll: false });
      else if (term) router.push(url);
    }, 350);
    return () => clearTimeout(t);
    // Sólo reacciona a lo que escribe el usuario, no a cambios de URL.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [value]);

  return (
    <label className="search">
      <Search className="search__icon" aria-hidden="true" />
      <span className="sr-only">{t("header.searchLabel")}</span>
      <input
        type="search"
        placeholder={t("header.searchPlaceholder")}
        value={value}
        onChange={(e) => setValue(e.target.value)}
      />
    </label>
  );
}

/**
 * Idioma de la interfaz y de los textos del catálogo (sinopsis y reseñas).
 * La interfaz se traduce siempre (diccionarios propios); el catálogo, con IA,
 * sólo si el LLM está disponible: si no, queda en el original.
 */
function LanguageSelect() {
  const { language, setLanguage } = useContentLanguage();
  const { llmAvailable } = useAssistantStatus();
  const { t } = useI18n();
  return (
    <label className="lang-select" title={t(llmAvailable ? "header.languageHintAi" : "header.languageHint")}>
      <Languages className="lang-select__icon" aria-hidden="true" />
      <span className="sr-only">{t("header.language")}</span>
      <select
        value={language}
        onChange={(e) => {
          if (isContentLanguage(e.target.value)) setLanguage(e.target.value);
        }}
      >
        {LANGUAGES.map((l) => (
          <option key={l.code} value={l.code}>
            {l.label}
          </option>
        ))}
        <option value="original">{t("header.original")}</option>
      </select>
    </label>
  );
}

function ProfileButton() {
  const { user, openPicker } = useActiveUser();
  const { t } = useI18n();
  if (!user) return <span className="profile-btn profile-btn--placeholder" aria-hidden="true" />;
  return (
    <button className="profile-btn" onClick={openPicker} title={t("header.switchProfile")}>
      <Avatar id={user.id} name={user.name} size={34} />
      <span className="profile-btn__label">
        <span className="profile-btn__name">{user.name ?? user.id}</span>
        <span className="profile-btn__hint">{t("header.switchProfileShort")}</span>
      </span>
    </button>
  );
}
