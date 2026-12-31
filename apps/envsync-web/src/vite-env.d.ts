/// <reference types="vite/client" />

/** False in an open source build, which has none of the proprietary pages. */
declare const __ENTERPRISE__: boolean;

interface ImportMetaEnv {
  readonly VITE_OTEL_SERVICE_NAME?: string;
  readonly VITE_OTEL_TRACE_SAMPLE_RATE?: string;
  readonly VITE_APP_VERSION?: string;
  readonly VITE_POSTHOG_UI_HOST?: string;
}
