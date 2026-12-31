/** How the dashboard looks in this browser. In a cookie, so the server draws it right the first time. */
export type Preferences = {
  theme: "system" | "light" | "dark";
  sidebar: boolean;
  projects: "cards" | "list";
  /** The list of first steps on the Projects page. */
  welcome: boolean;
};

export const PREFERENCES_COOKIE = "envsync_view";
export const defaultPreferences: Preferences = { theme: "system", sidebar: true, projects: "cards", welcome: true };

const YEAR = 365 * 24 * 60 * 60;

export function readPreferences(text: string | undefined): Preferences {
  try {
    const saved = JSON.parse(decodeURIComponent(text ?? "")) as Partial<Preferences>;
    return {
      theme: saved.theme === "light" || saved.theme === "dark" ? saved.theme : "system",
      sidebar: saved.sidebar !== false,
      projects: saved.projects === "list" ? "list" : "cards",
      welcome: saved.welcome !== false,
    };
  } catch {
    return defaultPreferences;
  }
}

export function writePreferences(preferences: Preferences) {
  const value = encodeURIComponent(JSON.stringify(preferences));
  document.cookie = `${PREFERENCES_COOKIE}=${value}; path=/; max-age=${YEAR}; SameSite=Lax`;
}
