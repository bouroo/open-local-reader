import { createContext, useContext } from "react";
import type { Profile, Settings } from "@/types";

export interface SettingsContextValue {
  settings: Settings;
  update: (patch: Partial<Settings>) => void;
  activeProfile: Profile | undefined;
}

export const SettingsContext = createContext<SettingsContextValue | null>(null);

export function useSettings(): SettingsContextValue {
  const ctx = useContext(SettingsContext);
  if (!ctx) throw new Error("useSettings must be used inside SettingsContext");
  return ctx;
}
