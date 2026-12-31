import { createContext, type ReactNode, use, useState } from "react";

import { defaultPreferences, type Preferences, writePreferences } from "./preferences";

type Value = readonly [Preferences, (change: Partial<Preferences>) => void];

const Context = createContext<Value>([defaultPreferences, () => {}]);

export const usePreferences = () => use(Context);

export function PreferencesProvider({ start, children }: { start: Preferences; children: ReactNode }) {
  const [preferences, setPreferences] = useState(start);
  const change = (part: Partial<Preferences>) => {
    const next = { ...preferences, ...part };
    setPreferences(next);
    writePreferences(next);
    const root = document.documentElement;
    if (next.theme === "system") delete root.dataset.theme;
    else root.dataset.theme = next.theme;
  };
  return <Context value={[preferences, change]}>{children}</Context>;
}
