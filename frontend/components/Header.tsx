"use client";

import Link from "next/link";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { Suspense, useEffect, useState } from "react";
import { Languages, Search } from "lucide-react";
import { useAssistantStatus } from "@/components/AssistantStatusProvider";
import { Avatar } from "@/components/Avatar";
import { useContentLanguage } from "@/components/LanguageProvider";
import { LogoMark } from "@/components/Logo";
import { useActiveUser } from "@/components/UserProvider";
import { DEFAULT_LANGUAGE, LANGUAGES, isContentLanguage } from "@/lib/languages";

export function Header() {
  const [scrolled, setScrolled] = useState(false);

  useEffect(() => {
    const onScroll = () => setScrolled(window.scrollY > 24);
    onScroll();
    window.addEventListener("scroll", onScroll, { passive: true });
    return () => window.removeEventListener("scroll", onScroll);
  }, []);

  return (
    <header className={`header${scrolled ? " header--solid" : ""}`}>
      <Link href="/" className="brand" aria-label="DCIC-Flix, inicio">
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
        <LanguageSelect />
        <ProfileButton />
      </div>
    </header>
  );
}

function SearchBox() {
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
      <span className="sr-only">Buscar por título</span>
      <input
        type="search"
        placeholder="Títulos…"
        value={value}
        onChange={(e) => setValue(e.target.value)}
      />
    </label>
  );
}

/**
 * Idioma de los textos del catálogo (sinopsis y reseñas), traducidos con IA.
 * Sólo se ofrece si el servicio de traducción (el LLM) está disponible.
 */
function LanguageSelect() {
  const { language, setLanguage } = useContentLanguage();
  const { llmAvailable } = useAssistantStatus();
  if (!llmAvailable) return null;
  const label = "Idioma de sinopsis y reseñas";
  return (
    <label className="lang-select" title={`${label} (traducción con IA)`}>
      <Languages className="lang-select__icon" aria-hidden="true" />
      <span className="sr-only">{label}</span>
      <select
        value={language ?? DEFAULT_LANGUAGE}
        disabled={language === undefined}
        onChange={(e) => {
          if (isContentLanguage(e.target.value)) setLanguage(e.target.value);
        }}
      >
        {LANGUAGES.map((l) => (
          <option key={l.code} value={l.code}>
            {l.label}
          </option>
        ))}
        <option value="original">Original</option>
      </select>
    </label>
  );
}

function ProfileButton() {
  const { user, openPicker } = useActiveUser();
  if (!user) return <span className="profile-btn profile-btn--placeholder" aria-hidden="true" />;
  return (
    <button className="profile-btn" onClick={openPicker} title="Cambiar de perfil">
      <Avatar id={user.id} name={user.name} size={34} />
      <span className="profile-btn__label">
        <span className="profile-btn__name">{user.name ?? user.id}</span>
        <span className="profile-btn__hint">Cambiar perfil</span>
      </span>
    </button>
  );
}
