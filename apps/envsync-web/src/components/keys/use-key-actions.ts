import { useRouter } from "@tanstack/react-router";

import { toast } from "@/components/ui/toast";
import { rollBackKey, saveKeys, undoKeys } from "@/data/keys.functions";
import { revealCurrentSecret } from "@/data/recovery.functions";
import type { Environment } from "@/data/session.functions";
import { copy, copyLater } from "@/lib/copy";
import type { KeyEdit, KeyKind } from "@/lib/keys";
import { useAccess, useAct, useProject } from "@/lib/use-shell";
import type { StoredKey } from "@/server/keys.server";

export function useKeyActions() {
  const project = useProject();
  const can = useAccess();
  const act = useAct();
  const router = useRouter();
  const placeOf = (env: Environment, kind: KeyKind) => ({ projectId: project.id, envId: env.id, kind });
  const reveal = (env: Environment, key: string) =>
    revealCurrentSecret({ data: { projectId: project.id, envId: env.id, key } });

  /** Resolves to false when it didn't work. Undo goes through the history, which not every plan has. */
  const save = async (env: Environment, kind: KeyKind, edits: KeyEdit[], done: string) => {
    const place = placeOf(env, kind);
    const many = edits.length > 1;
    const saved = await act(() => saveKeys({ data: { place, edits } }), {
      failed: many ? "Not everything was saved" : "Nothing was changed",
    });
    if (saved === false) {
      // Some of it may have been saved before the rest failed.
      if (many) await router.invalidate({ sync: true });
      return false;
    }
    const steps = edits.map(({ key, operation }) => ({ key, operation }));
    const undo = () =>
      void act(() => undoKeys({ data: { place, edits: steps } }), {
        done: "Undone",
        failed: "It couldn't be undone",
      });
    toast.success(done, { action: can.recovery ? { label: "Undo", run: undo } : undefined });
    return true;
  };

  /** Copies a value, or a whole `KEY=value` line. */
  const copyValue = (env: Environment, kind: KeyKind, { key, value }: StoredKey, line = false) => {
    const name = line ? "Line" : "Value";
    const wrap = (text: string) => (line ? `${key}=${text}` : text);
    if (kind === "variables") return void copy(wrap(value ?? ""), name);
    void copyLater(async () => wrap(await reveal(env, key)), name);
  };

  const rollBack = (env: Environment, kind: KeyKind, key: string, snapshot: string) =>
    act(() => rollBackKey({ data: { place: placeOf(env, kind), key, snapshot } }), {
      done: `${key} rolled back in ${env.name}`,
      failed: "Nothing was rolled back",
    });

  return { reveal, save, copyValue, rollBack };
}
