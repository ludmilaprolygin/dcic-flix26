"use client";

import { usePathname } from "next/navigation";
import { createContext, useCallback, useContext, useMemo, useState, useSyncExternalStore } from "react";
import type { UserProfile } from "@/lib/types";

// Identidad activa (usr_0001..usr_2000) guardada en localStorage. Se lee con
// useSyncExternalStore para evitar desajustes de hidratación y sincronizar
// entre pestañas.

const STORAGE_KEY = "dcicflix.activeUser";
const CHANGE_EVENT = "dcicflix:user-change";

function subscribe(onChange: () => void): () => void {
  window.addEventListener("storage", onChange);
  window.addEventListener(CHANGE_EVENT, onChange);
  return () => {
    window.removeEventListener("storage", onChange);
    window.removeEventListener(CHANGE_EVENT, onChange);
  };
}

const readSnapshot = (): string | null => window.localStorage.getItem(STORAGE_KEY);
const readServerSnapshot = (): string | undefined => undefined;

function parseUser(raw: string | null | undefined): UserProfile | null | undefined {
  if (raw === undefined) return undefined;
  if (raw === null) return null;
  try {
    const value = JSON.parse(raw) as UserProfile;
    return typeof value?.id === "string" ? value : null;
  } catch {
    return null;
  }
}

interface UserContextValue {
  /** `undefined` mientras hidrata; `null` si todavía no se eligió usuario. */
  user: UserProfile | null | undefined;
  setUser: (user: UserProfile) => void;
  pickerOpen: boolean;
  openPicker: () => void;
  closePicker: () => void;
}

const UserContext = createContext<UserContextValue | null>(null);

export function UserProvider({ children }: { children: React.ReactNode }) {
  const raw = useSyncExternalStore(subscribe, readSnapshot, readServerSnapshot);
  const user = useMemo(() => parseUser(raw), [raw]);
  const [pickerRequested, setPickerRequested] = useState(false);
  // La auditoría es para evaluadores: no exige elegir un perfil.
  const requiresUser = !usePathname().startsWith("/audit");

  const setUser = useCallback((next: UserProfile) => {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(next));
    window.dispatchEvent(new Event(CHANGE_EVENT));
    setPickerRequested(false);
  }, []);

  const value = useMemo<UserContextValue>(
    () => ({
      user,
      setUser,
      // Sin usuario elegido, el selector se muestra siempre (salvo en /audit).
      pickerOpen: pickerRequested || (requiresUser && user === null),
      openPicker: () => setPickerRequested(true),
      closePicker: () => setPickerRequested(false),
    }),
    [user, setUser, pickerRequested, requiresUser],
  );

  return <UserContext value={value}>{children}</UserContext>;
}

export function useActiveUser(): UserContextValue {
  const ctx = useContext(UserContext);
  if (!ctx) throw new Error("useActiveUser debe usarse dentro de <UserProvider>");
  return ctx;
}
