import { useNavigate, useSearch } from "@tanstack/react-router";
import { useEffect, useState } from "react";

type Raw = Record<string, unknown>;

/** Reads named strings from an address, leaving out whatever isn't there. */
export const texts =
  <K extends string>(...names: K[]) =>
  (search: Raw) => {
    const found: Partial<Record<K, string>> = {};
    for (const name of names) {
      const value = search[name];
      // The router reads `?key=2024` as a number.
      if (typeof value === "string" || typeof value === "number") found[name] = String(value);
    }
    return found;
  };

export const createSearch = (search: Raw): { create?: boolean } => (search.create ? { create: true } : {});

/** A "create" dialog that a link can open with `?create=true`. The page's route needs `createSearch`. */
export function useCreateDialog(allowed: boolean) {
  const { create } = useSearch({ strict: false }) as { create?: boolean };
  const navigate = useNavigate();
  const [open, setOpen] = useState(!!create && allowed);
  useEffect(() => {
    if (!create) return;
    setOpen(allowed);
    // Otherwise going back, or reloading, would open it again.
    void navigate({ to: ".", search: ({ create: _, ...rest }: Raw) => rest, replace: true } as never);
  }, [create, allowed, navigate]);
  return [open, setOpen] as const;
}
