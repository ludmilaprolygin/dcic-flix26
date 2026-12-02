"use client";

import Link from "next/link";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { Suspense, useEffect, useState } from "react";
import { Avatar } from "@/components/Avatar";
import { LogoMark } from "@/components/Logo";
import { useActiveUser } from "@/components/UserProvider";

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
      <nav className="header__nav">
        <Link href="/">Inicio</Link>
      </nav>
      <div className="header__actions">
        {/* SearchBox lee la URL (useSearchParams) y necesita su propio límite de
            Suspense. ProfileButton queda afuera para hidratar junto con
            UserProvider y no desfasarse del usuario guardado. */}
        <Suspense fallback={<span className="search" aria-hidden="true" />}>
          <SearchBox />
        </Suspense>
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
      <svg className="search__icon" viewBox="0 0 24 24" aria-hidden="true">
        <path d="M10.5 3a7.5 7.5 0 0 1 5.9 12.1l4.3 4.3-1.4 1.4-4.3-4.3A7.5 7.5 0 1 1 10.5 3Zm0 2a5.5 5.5 0 1 0 0 11 5.5 5.5 0 0 0 0-11Z" />
      </svg>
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
