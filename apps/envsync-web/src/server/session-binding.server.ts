import { sessionStoreNamespace, type SessionStoreNamespace } from "./session-store-engine";

let remembered: SessionStoreNamespace | undefined;

/** The Worker entry stores the binding from the fetch `env` before the request runs. */
export function rememberSessionStore(value: unknown) {
  const namespace = sessionStoreNamespace(value);
  if (namespace) remembered = namespace;
}

export function rememberedSessionStore(): SessionStoreNamespace | null {
  return remembered ?? null;
}
