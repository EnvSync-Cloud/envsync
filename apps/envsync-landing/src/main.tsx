import { initTelemetry } from "@/telemetry";

initTelemetry();

import "@fontsource/inter/400.css";
import "@fontsource/inter/500.css";
import "@fontsource/jetbrains-mono/400.css";

import { createRoot } from 'react-dom/client'
import { ThemeProvider } from 'next-themes'
import App from './App.tsx'
import './index.css'

// A tab opened before a deploy can ask for a page file that no longer exists.
// Reload once to get the new build. The timestamp stops a reload loop.
window.addEventListener("vite:preloadError", (event) => {
  const key = "envsync-preload-reload";
  try {
    if (Date.now() - Number(sessionStorage.getItem(key)) < 10_000) return;
    sessionStorage.setItem(key, String(Date.now()));
  } catch {
    return;
  }
  event.preventDefault();
  window.location.reload();
});

createRoot(document.getElementById("root")!).render(
  <ThemeProvider attribute="class" defaultTheme="dark" forcedTheme="dark" enableSystem={false} storageKey="envsync-theme">
    <App />
  </ThemeProvider>
);
