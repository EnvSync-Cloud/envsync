import { useState } from "react";

import { useAsk } from "@shell/components/ui/dialog";
import type { Project } from "@shell/data/session.functions";
import { useAct, useShell } from "@shell/lib/use-shell";

import { deleteRotation, rotateNow, type Rotations, updateRotation } from "../../data/rotation.functions";
import { isAllowed, useNoRule } from "../common/password-rules";
import { minutesInWords, type Rotation } from "./rotations";
import { RotationDialog } from "./rotation-dialog";

/** What both rotation pages can do. Render `dialogs` once on the page. */
export function useRotations({ rotations, rules, hosts }: Rotations, projects: Project[]) {
  const { me } = useShell();
  const act = useAct();
  const noRule = useNoRule();
  const [ask, question] = useAsk();
  const [open, setOpen] = useState<"new" | Rotation | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);

  const run = async ({ id, key }: Rotation) => {
    setBusyId(id);
    await act(() => rotateNow({ data: id }), {
      done: `${key} has a new value`,
      failed: `${key} was not rotated`,
    });
    setBusyId(null);
  };

  const rotate = (rotation: Rotation) => {
    const { id, key, overlap, lastAt } = rotation;
    // Asking the API without a rule would also leave a refusal in the activity log.
    if (rules && !isAllowed(rules, me.id, "rotate", id)) {
      return ask(noRule(`rotate ${key} by hand`, "It still rotates by itself on its schedule."));
    }
    const first = lastAt
      ? ""
      : " This is the first time, so the password you have today isn't removed at the source. Remove it there yourself.";
    ask({
      title: `Rotate ${key} now?`,
      body: `A new value is made at the source and saved here. The old one keeps working for ${minutesInWords(overlap).toLowerCase()}, so running apps can catch up.${first}`,
      action: "Rotate now",
      calm: true,
      run: () => run(rotation),
    });
  };

  const stop = ({ id, key }: Rotation) =>
    ask({
      title: `Stop rotating ${key}?`,
      body: "The secret keeps its current value, and nobody changes it for you any more. Users that EnvSync made at the source stay there until you remove them.",
      action: "Stop rotating",
      run: async () =>
        (await act(() => deleteRotation({ data: id }), { done: `${key} no longer rotates` })) !== false,
    });

  const pause = ({ id, on }: Rotation) =>
    act(() => updateRotation({ data: { id, on: !on } }), { done: on ? "Paused" : "Rotating again" });

  return {
    busyId,
    rotate,
    stop,
    pause,
    edit: (rotation: Rotation) => setOpen(rotation),
    add: () => setOpen("new"),
    dialogs: (
      <>
        <RotationDialog
          open={open !== null}
          onClose={() => setOpen(null)}
          projects={projects}
          rotations={rotations}
          hosts={hosts}
          editing={open === "new" ? null : open}
        />
        {question}
      </>
    ),
  };
}

export type RotationTools = ReturnType<typeof useRotations>;

export const Rotating = () => (
  <span className="busy-text">
    <i className="spin" aria-hidden="true" />
    Rotating
  </span>
);
